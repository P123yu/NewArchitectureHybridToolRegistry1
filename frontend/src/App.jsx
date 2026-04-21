import React, { useState, useRef, useEffect } from 'react';
import axios from 'axios';
import { 
  Send, Bot, User, Sparkles, MessageSquare, Plus, Trash2, 
  Settings, Database, RefreshCw, X, ChevronRight, Layout
} from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';

const API_BASE = "http://localhost:8000";

// Simple Session ID generator
const generateSessionId = () => `session_${Math.random().toString(36).substr(2, 9)}`;

function App() {
  const [view, setView] = useState('chat'); // 'chat' or 'tools'
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [sessionId, setSessionId] = useState(() => {
    return localStorage.getItem('gemini_session_id') || generateSessionId();
  });
  const [tools, setTools] = useState([]);
  const [isToolsLoading, setIsToolsLoading] = useState(false);
  
  // New tool form state
  const [newTool, setNewTool] = useState({
    name: "",
    description: "",
    endpoint_url: "",
    method: "GET",
    mock_data_json: ""
  });

  const messagesEndRef = useRef(null);

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  };

  // 1. Initial Load: Restore Session & History
  useEffect(() => {
    if (view === 'chat') {
      localStorage.setItem('gemini_session_id', sessionId);
      fetchHistory();
    } else {
      fetchTools();
    }
  }, [sessionId, view]);

  useEffect(() => {
    if (view === 'chat') scrollToBottom();
  }, [messages]);

  const fetchHistory = async () => {
    try {
      const response = await axios.get(`${API_BASE}/history/${sessionId}`);
      if (response.data.history) {
        setMessages(response.data.history);
      }
    } catch (error) {
      console.error("Error fetching history:", error);
    }
  };

  const fetchTools = async () => {
    setIsToolsLoading(true);
    try {
      const response = await axios.get(`${API_BASE}/tools`);
      setTools(response.data.tools || []);
    } catch (error) {
      console.error("Error fetching tools:", error);
    } finally {
      setIsToolsLoading(false);
    }
  };

  const handleSend = async (e) => {
    e.preventDefault();
    if (!input.trim() || loading) return;

    const userMessage = { role: "user", content: input };
    setMessages(prev => [...prev, userMessage]);
    setInput("");
    setLoading(true);

    try {
      const response = await axios.post(`${API_BASE}/chat`, {
        message: input,
        session_id: sessionId
      });

      const assistantMessage = { role: "assistant", content: response.data.response };
      setMessages(prev => [...prev, assistantMessage]);
    } catch (error) {
      console.error("Error sending message:", error);
      const backendError = error.response?.data?.detail;
      const errorText = backendError || "Sorry, I'm having trouble connecting to the brain. 🧠";
      
      setMessages(prev => [...prev, { role: "assistant", content: errorText }]);
    } finally {
      setLoading(false);
    }
  };

  const addTool = async (e) => {
    e.preventDefault();
    try {
      let mockData = {};
      if (newTool.mock_data_json.trim()) {
        try {
          mockData = JSON.parse(newTool.mock_data_json);
        } catch (e) {
          return alert("Invalid JSON in Mock Data field!");
        }
      }

      const payload = {
        name: newTool.name,
        description: newTool.description,
        endpoint_url: newTool.endpoint_url || null,
        method: newTool.method,
        mock_data: mockData
      };

      await axios.post(`${API_BASE}/tools`, payload);
      setNewTool({ name: "", description: "", endpoint_url: "", method: "GET", mock_data_json: "" });
      fetchTools();
    } catch (error) {
      alert(`Error: ${error.response?.data?.detail || error.message}`);
    }
  };

  const deleteTool = async (name) => {
    if (!window.confirm(`Delete tool ${name}?`)) return;
    try {
      await axios.delete(`${API_BASE}/tools/${name}`);
      fetchTools();
    } catch (error) {
      alert(`Error: ${error.response?.data?.detail || error.message}`);
    }
  };

  const reloadRegistry = async () => {
    try {
      await axios.post(`${API_BASE}/tools/reload`);
      alert("LLM Tool Registry reloaded successfully! 🚀");
      fetchTools();
    } catch (error) {
      alert(`Reload failed: ${error.message}`);
    }
  };

  const startNewChat = () => {
    const newId = generateSessionId();
    setSessionId(newId);
    setMessages([]);
    setView('chat');
  };

  return (
    <div className="app-container">
      {/* Sidebar */}
      <aside className="sidebar">
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', marginBottom: '2.5rem', padding: '0 0.5rem' }}>
          <div style={{ background: 'var(--primary)', padding: '0.5rem', borderRadius: '0.75rem' }}>
            <Bot size={24} color="white" />
          </div>
          <h2 style={{ fontSize: '1.5rem', fontWeight: 700 }}>Gemini AI</h2>
        </div>

        <nav className="nav-group">
          <button 
            className={`nav-item ${view === 'chat' ? 'active' : ''}`}
            onClick={() => setView('chat')}
          >
            <MessageSquare size={18} />
            Chat Session
          </button>
          <button 
            className={`nav-item ${view === 'tools' ? 'active' : ''}`}
            onClick={() => setView('tools')}
          >
            <Settings size={18} />
            Manage Tools
          </button>
        </nav>

        <div style={{ flex: 1, overflowY: 'auto', marginTop: '2rem' }}>
          <p style={{ color: 'var(--text-muted)', fontSize: '0.875rem', marginBottom: '1rem', padding: '0 0.5rem' }}>ACTIONS</p>
          <button 
            onClick={startNewChat}
            className="sidebar-btn"
          >
            <Plus size={18} />
            New History
          </button>
        </div>

        <div className="sidebar-footer">
          <div className="user-avatar">
            <User size={18} color="white" />
          </div>
          <div>
            <p style={{ fontSize: '0.875rem', fontWeight: 600 }}>Guest User</p>
            <p style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>{view === 'chat' ? 'Persistent Chat' : 'Tool Registry'}</p>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <main className="chat-main">
        {view === 'chat' ? (
          /* CHAT VIEW */
          <>
            <header className="chat-header">
              <div style={{ display: 'flex', alignItems: 'center', gap: '1rem' }}>
                <div style={{ color: 'var(--accent)' }}>
                  <Sparkles size={20} />
                </div>
                <div>
                  <h3 style={{ fontSize: '1.1rem', fontWeight: 600 }}>Dynamic Agent</h3>
                  <p style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>Connected to Postgres Memory</p>
                </div>
              </div>
            </header>

            <div className="messages-container">
              {messages.length === 0 && (
                <div className="empty-state">
                  <div className="empty-icon">
                    <Bot size={40} color="var(--primary)" />
                  </div>
                  <div>
                    <h2 style={{ fontSize: '2rem', marginBottom: '0.5rem' }}>Ready to Assist</h2>
                    <p style={{ color: 'var(--text-muted)', maxWidth: '400px' }}>I can use any tools you add in the Tools dashboard. Try asking for the weather if you've added the mock tool!</p>
                  </div>
                </div>
              )}

              <AnimatePresence>
                {messages.map((msg, idx) => (
                  <motion.div 
                    key={idx}
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    className={`message ${msg.role}`}
                  >
                    {msg.content}
                  </motion.div>
                ))}
                {loading && (
                  <motion.div 
                    className="message assistant thinking"
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                  >
                    <div className="dot-pulse"></div>
                    Thinking...
                  </motion.div>
                )}
              </AnimatePresence>
              <div ref={messagesEndRef} />
            </div>

            <div className="input-container">
              <form onSubmit={handleSend} className="input-wrapper">
                <input 
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  placeholder="Ask me something that needs a tool..."
                  autoFocus
                />
                <button type="submit" className="send-btn" disabled={!input.trim() || loading}>
                  <Send size={20} />
                </button>
              </form>
            </div>
          </>
        ) : (
          /* TOOLS MANAGEMENT VIEW */
          <div className="tools-view">
            <header className="chat-header">
              <div style={{ display: 'flex', alignItems: 'center', gap: '1rem' }}>
                <div style={{ color: 'var(--accent)' }}>
                  <Database size={20} />
                </div>
                <div>
                  <h3 style={{ fontSize: '1.1rem', fontWeight: 600 }}>Tool Registry</h3>
                  <p style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>Manage your agent's capabilities</p>
                </div>
              </div>
              <button onClick={reloadRegistry} className="reload-btn">
                <RefreshCw size={18} />
                Reload Registry
              </button>
            </header>

            <div className="tools-content">
              <div className="tool-form-card">
                <h4><Plus size={18} /> Add New Tool</h4>
                <form onSubmit={addTool} className="tool-form">
                  <div className="form-group">
                    <label>Tool Name</label>
                    <input 
                      required
                      placeholder="e.g. get_weather" 
                      value={newTool.name}
                      onChange={e => setNewTool({...newTool, name: e.target.value})}
                    />
                  </div>
                  <div className="form-group">
                    <label>Description</label>
                    <input 
                      required
                      placeholder="e.g. Fetches weather data for a city" 
                      value={newTool.description}
                      onChange={e => setNewTool({...newTool, description: e.target.value})}
                    />
                  </div>
                  <div className="form-group">
                    <label>Endpoint URL</label>
                    <input 
                      required
                      placeholder="http://localhost:8000/mock/weather" 
                      value={newTool.endpoint_url}
                      onChange={e => setNewTool({...newTool, endpoint_url: e.target.value})}
                    />
                  </div>
                  <div className="form-row">
                    <div className="form-group" style={{ flex: 1 }}>
                      <label>Method</label>
                      <select 
                        value={newTool.method}
                        onChange={e => setNewTool({...newTool, method: e.target.value})}
                      >
                        <option value="GET">GET</option>
                        <option value="POST">POST</option>
                      </select>
                    </div>
                  </div>

                  <div className="form-group">
                    <label>Mock Data (JSON Lookup Map)</label>
                    <textarea 
                      placeholder='e.g. {"mumbai": "32 degrees", "123": "$5000"}' 
                      style={{ 
                        height: '100px', 
                        padding: '0.75rem', 
                        background: 'rgba(0,0,0,0.2)', 
                        border: '1px solid var(--glass-border)',
                        borderRadius: '0.75rem',
                        color: 'white',
                        fontFamily: 'monospace',
                        fontSize: '0.8rem'
                      }}
                      value={newTool.mock_data_json}
                      onChange={e => setNewTool({...newTool, mock_data_json: e.target.value})}
                    />
                    <p style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>
                      If provided, the system will look up the LLM's query in this JSON first.
                    </p>
                  </div>

                  <button type="submit" className="add-tool-btn">Save Tool</button>
                </form>
              </div>

              <div className="tool-list-section">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.5rem' }}>
                  <h4>Active Tools ({tools.length})</h4>
                </div>
                
                {isToolsLoading ? (
                  <div className="tools-loading">Loading tools from database...</div>
                ) : tools.length === 0 ? (
                  <div className="no-tools-card">
                    No tools configured. Start by adding one to the left.
                  </div>
                ) : (
                  <div className="tools-grid">
                    {tools.map(tool => (
                      <div key={tool.name} className="tool-card">
                        <div className="tool-card-header">
                          <div style={{ display: 'flex', gap: '0.5rem' }}>
                            <span className={`tool-badge ${tool.source}`}>{tool.source.toUpperCase()}</span>
                            {tool.has_mock && <span className="tool-badge mock">MOCK DATA</span>}
                          </div>
                          {tool.source === 'db' && (
                            <button onClick={() => deleteTool(tool.name)} className="delete-tool-btn">
                              <Trash2 size={16} />
                            </button>
                          )}
                        </div>
                        <h5>{tool.name}</h5>
                        <p>{tool.description}</p>
                        {tool.endpoint_url && (
                          <p style={{ fontSize: '0.7rem', color: 'var(--text-muted)', marginTop: '0.5rem', wordBreak: 'break-all' }}>
                             URL: {tool.endpoint_url}
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </main>

      <style dangerouslySetInnerHTML={{ __html: `
        .nav-group { display: flex; flexDirection: column; gap: 0.5rem; }
        .nav-item {
          display: flex; align-items: center; gap: 0.75rem; 
          padding: 0.875rem 1rem; border-radius: 0.75rem;
          background: transparent; border: none; color: var(--text-muted);
          cursor: pointer; transition: all 0.2s; width: 100%; text-align: left;
        }
        .nav-item:hover { background: rgba(255,255,255,0.05); color: white; }
        .nav-item.active { background: rgba(99, 102, 241, 0.1); color: var(--primary); font-weight: 600; }
        
        .sidebar-btn {
          display: flex; align-items: center; gap: 0.75rem; 
          padding: 0.75rem 1rem; border-radius: 0.5rem;
          background: rgba(255,255,255,0.03); border: 1px solid var(--glass-border); color: white;
          cursor: pointer; width: 100%; margin-bottom: 1rem;
        }

        .tools-view { display: flex; flex-direction: column; height: 100%; overflow: hidden; }
        .tools-content { flex: 1; padding: 2rem; display: grid; grid-template-columns: 350px 1fr; gap: 2rem; overflow-y: auto; }
        
        .tool-form-card { background: var(--bg-card); border-radius: 1.5rem; border: 1px solid var(--glass-border); padding: 2rem; align-self: flex-start; }
        .tool-form-card h4 { margin-bottom: 1.5rem; color: white; display: flex; align-items: center; gap: 0.5rem; }
        .tool-form { display: flex; flex-direction: column; gap: 1.25rem; }
        .form-group { display: flex; flex-direction: column; gap: 0.5rem; }
        .form-group label { font-size: 0.8rem; color: var(--text-muted); font-weight: 500; }
        .form-group input, .form-group select { 
          padding: 0.75rem 1rem; background: rgba(0,0,0,0.2); border: 1px solid var(--glass-border); 
          border-radius: 0.75rem; color: white; outline: none; transition: border-color 0.2s;
        }
        .form-group input:focus { border-color: var(--primary); }
        .add-tool-btn { 
          margin-top: 1rem; padding: 1rem; background: var(--primary); color: white; 
          border: none; border-radius: 0.75rem; font-weight: 600; cursor: pointer; transition: opacity 0.2s;
        }
        .add-tool-btn:hover { opacity: 0.9; }

        .tools-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); gap: 1.5rem; }
        .tool-card { 
          background: var(--bg-card); border-radius: 1.25rem; border: 1px solid var(--glass-border); padding: 1.5rem;
          transition: transform 0.2s, border-color 0.2s; position: relative;
        }
        .tool-card:hover { transform: translateY(-3px); border-color: var(--primary); }
        .tool-card-header { display: flex; justify-content: space-between; align-items: center; margin-bottom: 1rem; }
        .tool-badge { font-size: 0.65rem; font-weight: 700; padding: 0.25rem 0.5rem; border-radius: 0.4rem; }
        .tool-badge.db { background: rgba(16, 185, 129, 0.2); color: #10b981; }
        .tool-badge.code { background: rgba(99, 102, 241, 0.2); color: var(--primary); }
        .tool-badge.mock { background: rgba(251, 191, 36, 0.2); color: #fbbf24; }
        .delete-tool-btn { background: none; border: none; color: #ef4444; cursor: pointer; opacity: 0.6; transition: opacity 0.2s; }
        .delete-tool-btn:hover { opacity: 1; }
        .reload-btn { 
          display: flex; align-items: center; gap: 0.5rem; padding: 0.6rem 1rem; 
          background: rgba(99, 102, 241, 0.1); border: 1px solid var(--primary); 
          color: var(--primary); border-radius: 0.75rem; font-size: 0.875rem; font-weight: 600; 
          cursor: pointer; transition: all 0.2s;
        }
        .reload-btn:hover { background: var(--primary); color: white; }

        .empty-state { flex: 1; display: flex; flex-direction: column; alignItems: center; justifyContent: center; textAlign: center; gap: 1.5rem; opacity: 0.7; }
        .thinking { display: flex; gap: 0.5rem; align-items: center; }
      `}} />
    </div>
  );
}

export default App;
