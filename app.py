import os
from flask import Flask, render_template, request, jsonify, session, redirect, url_for
from pymongo import MongoClient
from werkzeug.security import generate_password_hash, check_password_hash
from dotenv import load_dotenv
from bson.objectid import ObjectId
import datetime
from flask_socketio import SocketIO, join_room

load_dotenv()

app = Flask(__name__)
app.secret_key = os.environ.get("SECRET_KEY", "fallback_secret_key")
socketio = SocketIO(app, cors_allowed_origins="*")

import certifi

# Database Connection
MONGO_URI = os.environ.get("MONGO_URI")
client = MongoClient(MONGO_URI, tlsCAFile=certifi.where())
db = client.taskmanager
users_collection = db.users
tasks_collection = db.tasks

# --- Helper Functions ---
def login_required(f):
    from functools import wraps
    @wraps(f)
    def decorated_function(*args, **kwargs):
        if "user_id" not in session:
            return redirect(url_for('login_page'))
        return f(*args, **kwargs)
    return decorated_function

# --- SocketIO Handlers ---
@socketio.on('connect')
def handle_connect():
    user_id = session.get('user_id')
    if user_id:
        join_room(user_id)

# --- UI Routes ---
@app.route('/')
@login_required
def dashboard():
    return render_template('dashboard.html')

@app.route('/login')
def login_page():
    if "user_id" in session:
        return redirect(url_for('dashboard'))
    return render_template('login.html')

@app.route('/register')
def register_page():
    if "user_id" in session:
        return redirect(url_for('dashboard'))
    return render_template('register.html')

# --- Authentication APIs ---
@app.route('/api/auth/register', methods=['POST'])
def register():
    data = request.get_json()
    username = data.get('username')
    email = data.get('email')
    password = data.get('password')
    role = data.get('role', 'User')

    if not username or not email or not password:
        return jsonify({"error": "Missing required fields"}), 400

    if users_collection.find_one({"email": email}):
        return jsonify({"error": "User with this email already exists"}), 400

    hashed_password = generate_password_hash(password)
    user_id = users_collection.insert_one({
        "username": username,
        "email": email,
        "password": hashed_password,
        "role": role
    }).inserted_id

    return jsonify({"message": "User registered successfully"}), 201

@app.route('/api/auth/login', methods=['POST'])
def login():
    data = request.get_json()
    email = data.get('email')
    password = data.get('password')

    user = users_collection.find_one({"email": email})
    if user and check_password_hash(user['password'], password):
        session['user_id'] = str(user['_id'])
        session['username'] = user['username']
        session['role'] = user.get('role', 'User')
        return jsonify({"message": "Login successful"}), 200

    return jsonify({"error": "Invalid email or password"}), 401

@app.route('/api/auth/logout', methods=['POST'])
def logout():
    session.clear()
    return jsonify({"message": "Logged out successfully"}), 200

# --- Task APIs ---
@app.route('/api/tasks', methods=['GET'])
@login_required
def get_tasks():
    user_id = session.get('user_id')
    status_filter = request.args.get('status')
    priority_filter = request.args.get('priority')
    search_query = request.args.get('search')
    
    query = {"user_id": user_id}
    
    if status_filter:
        query['status'] = status_filter
    if priority_filter:
        query['priority'] = priority_filter
    if search_query:
        query['title'] = {"$regex": search_query, "$options": "i"}

    tasks = list(tasks_collection.find(query).sort("due_date", 1))
    
    # Format tasks for JSON serialization
    for task in tasks:
        task['_id'] = str(task['_id'])
    
    return jsonify(tasks), 200

@app.route('/api/tasks', methods=['POST'])
@login_required
def create_task():
    data = request.get_json()
    
    new_task = {
        "user_id": session.get('user_id'),
        "title": data.get('title'),
        "description": data.get('description', ''),
        "priority": data.get('priority', 'Medium'),
        "status": data.get('status', 'Pending'),
        "due_date": data.get('due_date'),
        "created_at": datetime.datetime.utcnow()
    }
    
    if not new_task['title']:
        return jsonify({"error": "Task title is required"}), 400
        
    result = tasks_collection.insert_one(new_task)
    new_task['_id'] = str(result.inserted_id)
    
    socketio.emit('task_updated', room=session.get('user_id'))
    return jsonify(new_task), 201

@app.route('/api/tasks/<task_id>', methods=['PUT'])
@login_required
def update_task(task_id):
    try:
        user_id = session.get('user_id')
        data = request.get_json()
        
        # Don't update immutable fields
        if '_id' in data:
            del data['_id']
        if 'user_id' in data:
            del data['user_id']
            
        result = tasks_collection.update_one(
            {"_id": ObjectId(task_id), "user_id": user_id},
            {"$set": data}
        )
        
        if result.matched_count == 0:
            return jsonify({"error": "Task not found or unauthorized"}), 404
            
        socketio.emit('task_updated', room=user_id)
        return jsonify({"message": "Task updated successfully"}), 200
    except Exception as e:
        return jsonify({"error": "Invalid Task ID"}), 400

@app.route('/api/tasks/<task_id>', methods=['DELETE'])
@login_required
def delete_task(task_id):
    try:
        user_id = session.get('user_id')
        result = tasks_collection.delete_one({"_id": ObjectId(task_id), "user_id": user_id})
        
        if result.deleted_count == 0:
            return jsonify({"error": "Task not found or unauthorized"}), 404
            
        socketio.emit('task_updated', room=user_id)
        return jsonify({"message": "Task deleted successfully"}), 200
    except Exception as e:
        return jsonify({"error": "Invalid Task ID"}), 400

# --- Dashboard Stats API ---
@app.route('/api/stats', methods=['GET'])
@login_required
def get_stats():
    user_id = session.get('user_id')
    
    total = tasks_collection.count_documents({"user_id": user_id})
    completed = tasks_collection.count_documents({"user_id": user_id, "status": "Completed"})
    pending = tasks_collection.count_documents({"user_id": user_id, "status": "Pending"})
    in_progress = tasks_collection.count_documents({"user_id": user_id, "status": "In Progress"})
    
    return jsonify({
        "total": total,
        "completed": completed,
        "pending": pending,
        "in_progress": in_progress
    }), 200

if __name__ == '__main__':
    socketio.run(app, debug=True, port=5000, allow_unsafe_werkzeug=True)
