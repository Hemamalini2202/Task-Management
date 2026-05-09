// Theme Toggling
const themeToggle = document.getElementById('themeToggle');
if (themeToggle) {
    const icon = themeToggle.querySelector('i');
    
    // Set initial icon
    if (document.documentElement.getAttribute('data-theme') === 'dark') {
        icon.className = 'bx bx-sun';
    }

    themeToggle.addEventListener('click', () => {
        const currentTheme = document.documentElement.getAttribute('data-theme');
        const newTheme = currentTheme === 'light' ? 'dark' : 'light';
        
        document.documentElement.setAttribute('data-theme', newTheme);
        localStorage.setItem('theme', newTheme);
        
        icon.className = newTheme === 'light' ? 'bx bx-moon' : 'bx bx-sun';
    });
}

// Logout
const logoutBtn = document.getElementById('logoutBtn');
if (logoutBtn) {
    logoutBtn.addEventListener('click', async () => {
        await fetch('/api/auth/logout', { method: 'POST' });
        window.location.href = '/login';
    });
}

// Dashboard Logic
if (document.getElementById('taskGrid')) {
    let currentTasks = [];
    
    // Initialize Socket.IO
    const socket = io();
    socket.on('task_updated', () => {
        loadDashboardData();
    });

    // Load Data
    const loadDashboardData = async () => {
        await Promise.all([fetchStats(), fetchTasks()]);
    };

    const fetchStats = async () => {
        try {
            const res = await fetch('/api/stats');
            if (res.ok) {
                const stats = await res.json();
                document.getElementById('stat-total').textContent = stats.total;
                document.getElementById('stat-pending').textContent = stats.pending;
                document.getElementById('stat-progress').textContent = stats.in_progress;
                document.getElementById('stat-completed').textContent = stats.completed;
            }
        } catch (e) {
            console.error('Error fetching stats:', e);
        }
    };

    const fetchTasks = async () => {
        try {
            const status = document.getElementById('statusFilter').value;
            const priority = document.getElementById('priorityFilter').value;
            const search = document.getElementById('searchInput').value;
            
            let queryParams = new URLSearchParams();
            if (status) queryParams.append('status', status);
            if (priority) queryParams.append('priority', priority);
            if (search) queryParams.append('search', search);

            const res = await fetch(`/api/tasks?${queryParams.toString()}`);
            if (res.ok) {
                currentTasks = await res.json();
                renderTasks(currentTasks);
            }
        } catch (e) {
            console.error('Error fetching tasks:', e);
        }
    };

    // Render Tasks
    const renderTasks = (tasks) => {
        const grid = document.getElementById('taskGrid');
        grid.innerHTML = '';

        if (tasks.length === 0) {
            grid.innerHTML = '<div class="text-center text-muted mt-4" style="grid-column: 1 / -1;">No tasks found.</div>';
            return;
        }

        tasks.forEach(task => {
            let statusBadgeClass = 'badge-pending';
            if (task.status === 'In Progress') statusBadgeClass = 'badge-progress';
            if (task.status === 'Completed') statusBadgeClass = 'badge-completed';

            // Format date safely
            let dateStr = 'No due date';
            if (task.due_date) {
                const d = new Date(task.due_date);
                dateStr = !isNaN(d.getTime()) ? d.toLocaleDateString() : task.due_date;
            }

            const card = document.createElement('div');
            card.className = 'card task-card';
            card.setAttribute('data-priority', task.priority);
            
            card.innerHTML = `
                <div class="task-header">
                    <h4 class="task-title">${escapeHTML(task.title)}</h4>
                    <span class="badge ${statusBadgeClass}">${task.status}</span>
                </div>
                <div class="task-desc">${escapeHTML(task.description || 'No description')}</div>
                <div class="task-footer">
                    <div class="text-sm text-muted">
                        <i class='bx bx-calendar'></i> ${dateStr}
                    </div>
                    <div class="flex gap-2">
                        <button class="btn-icon" onclick='editTask(${JSON.stringify(task).replace(/'/g, "&#39;")})'>
                            <i class='bx bx-edit-alt'></i>
                        </button>
                        <button class="btn-icon" style="color: var(--danger-color)" onclick="deleteTask('${task._id}')">
                            <i class='bx bx-trash'></i>
                        </button>
                    </div>
                </div>
            `;
            grid.appendChild(card);
        });
    };

    // Helper to prevent XSS
    const escapeHTML = (str) => {
        const div = document.createElement('div');
        div.textContent = str;
        return div.innerHTML;
    };

    // Filters Event Listeners
    document.getElementById('statusFilter').addEventListener('change', fetchTasks);
    document.getElementById('priorityFilter').addEventListener('change', fetchTasks);
    
    let searchTimeout;
    document.getElementById('searchInput').addEventListener('input', () => {
        clearTimeout(searchTimeout);
        searchTimeout = setTimeout(fetchTasks, 300);
    });

    // Modal Logic
    window.openTaskModal = () => {
        document.getElementById('taskForm').reset();
        document.getElementById('taskId').value = '';
        document.getElementById('modalTitle').textContent = 'Create Task';
        document.getElementById('statusGroup').style.display = 'none';
        document.getElementById('taskModal').classList.add('active');
    };

    window.closeTaskModal = () => {
        document.getElementById('taskModal').classList.remove('active');
    };

    window.editTask = (task) => {
        document.getElementById('taskId').value = task._id;
        document.getElementById('taskTitle').value = task.title;
        document.getElementById('taskDesc').value = task.description || '';
        document.getElementById('taskPriority').value = task.priority || 'Medium';
        document.getElementById('taskStatus').value = task.status || 'Pending';
        
        if (task.due_date) {
            document.getElementById('taskDueDate').value = task.due_date;
        } else {
            document.getElementById('taskDueDate').value = '';
        }

        document.getElementById('modalTitle').textContent = 'Edit Task';
        document.getElementById('statusGroup').style.display = 'block';
        document.getElementById('taskModal').classList.add('active');
    };

    window.deleteTask = async (taskId) => {
        if (confirm('Are you sure you want to delete this task?')) {
            try {
                const res = await fetch(`/api/tasks/${taskId}`, { method: 'DELETE' });
                if (res.ok) {
                    loadDashboardData();
                }
            } catch (e) {
                console.error('Delete failed:', e);
            }
        }
    };

    // Form Submit (Create/Update)
    document.getElementById('taskForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        
        const taskId = document.getElementById('taskId').value;
        const payload = {
            title: document.getElementById('taskTitle').value,
            description: document.getElementById('taskDesc').value,
            due_date: document.getElementById('taskDueDate').value,
            priority: document.getElementById('taskPriority').value
        };

        if (taskId) {
            payload.status = document.getElementById('taskStatus').value;
        }

        const method = taskId ? 'PUT' : 'POST';
        const url = taskId ? `/api/tasks/${taskId}` : '/api/tasks';

        try {
            const res = await fetch(url, {
                method,
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            });

            if (res.ok) {
                closeTaskModal();
                loadDashboardData();
            } else {
                alert('Failed to save task');
            }
        } catch (e) {
            console.error('Save failed:', e);
        }
    });

    // Initial Load
    loadDashboardData();
}
