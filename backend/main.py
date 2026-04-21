import os
import uuid
import json
from typing import List, Optional
from typing_extensions import Annotated
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel
from dotenv import load_dotenv
from langchain_openai import ChatOpenAI
from langchain_core.messages import BaseMessage, HumanMessage, AIMessage, SystemMessage, ToolMessage
from fastapi.middleware.cors import CORSMiddleware
import psycopg
from langchain_postgres import PostgresChatMessageHistory

from tool_registry import ToolRegistry, ensure_tools_table
# from tools_code import CODE_TOOLS  <-- We are now using DB-based tools for mocks!

# Load environment variables
load_dotenv()

# --- 0. DATABASE SETUP ---

DB_URL = os.getenv("DATABASE_URL", "postgresql://postgres:postgres@localhost:5432/langchain-manual")
TABLE_NAME = "chat_history"

SYSTEM_PROMPT = (
    "You are a helpful AI assistant with persistent memory. "
    "You CAN remember previous messages in this conversation. "
    "The messages before the current one are your conversation history - use them to answer follow-up questions. "
    "Use tools when necessary to provide accurate info."
)

# Create the chat_history table automatically on startup
PostgresChatMessageHistory.create_tables(psycopg.connect(DB_URL), TABLE_NAME)
print("[OK] Database connected & chat_history table ready!")

# Create the tools config table
ensure_tools_table(DB_URL)


def to_uuid(session_id: str) -> str:
    """Convert any string session_id to a deterministic UUID."""
    try:
        uuid.UUID(session_id)
        return session_id  # Already a valid UUID
    except ValueError:
        return str(uuid.uuid5(uuid.NAMESPACE_DNS, session_id))


def get_session_history(session_id: str) -> PostgresChatMessageHistory:
    """Get a PostgresChatMessageHistory instance for the given session."""
    conn = psycopg.connect(DB_URL)
    return PostgresChatMessageHistory(
        TABLE_NAME,
        to_uuid(session_id),
        sync_connection=conn,
    )


# --- 1. TOOL REGISTRY (Hybrid: Code + DB) ---

registry = ToolRegistry()

# Register code-based tools (Only for TRULY complex logic from now on)
# registry.register_many(CODE_TOOLS)

# Load DB-configured tools (lightweight API wrappers)
registry.load_from_db(DB_URL)

# Map names to tools for the agent loop
available_tools = registry.available_tools

# --- 2. AGENT LOGIC ---

llm = ChatOpenAI(
    model=os.getenv("GEMINI_MODEL", "gemini-2.5-flash"),
    openai_api_key=os.getenv("GEMINI_API_KEY"),
    base_url=os.getenv("GEMINI_BASE_URL"),
    temperature=0
).bind_tools(registry.get_all_tools())

async def run_agent_loop(messages: List[BaseMessage]):
    current_messages = list(messages)
    
    for _ in range(5):
        response = llm.invoke(current_messages)
        current_messages.append(response)
        
        if not response.tool_calls:
            return response.content
        
        for tool_call in response.tool_calls:
            tool_name = tool_call["name"]
            tool_args = tool_call["args"]
            
            if tool_name in available_tools:
                tool_to_run = available_tools[tool_name]
                # LangChain tools can be invoked with the dictionary of arguments
                tool_result = tool_to_run.invoke(tool_args)
                current_messages.append(ToolMessage(
                    tool_call_id=tool_call["id"],
                    content=str(tool_result)
                ))
            else:
                current_messages.append(ToolMessage(
                    tool_call_id=tool_call["id"],
                    content=f"Tool {tool_name} not found."
                ))
    
    return current_messages[-1].content

# --- 3. FASTAPI APPLICATION ---

app = FastAPI(title="Gemini Chatbot with Persistent Memory")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

class ChatRequest(BaseModel):
    message: str
    session_id: str

@app.post("/chat")
async def chat_endpoint(request: ChatRequest):
    try:
        # 1. Get history manager for this session
        history = get_session_history(request.session_id)
        print(history,"new")
        print(history.messages,"*******************")

        # 2. If new session, add system message
        if len(history.messages) == 0:
            history.add_message(SystemMessage(content=SYSTEM_PROMPT))
        
        # 3. Add user message (auto-persisted to DB)
        history.add_user_message(request.message)

        # 4. Get all messages as LangChain objects (already converted!)
        lc_messages = history.messages

        # 5. Run Agent Loop
        final_content = await run_agent_loop(lc_messages)
        
        # 6. Save assistant response (auto-persisted to DB)
        history.add_ai_message(final_content)
        
        return {"response": final_content}
    
    except Exception as e:
        error_msg = str(e)
        print(f"Error: {error_msg}")
        if "leaked" in error_msg.lower():
            error_msg = "Critical Error: The Gemini API Key has been leaked and revoked. Please update your .env file with a fresh key."
        elif "quota" in error_msg.lower() or "429" in error_msg:
            error_msg = "Quota Exceeded: Your Gemini API free tier limit has been reached. Please try again later or upgrade your plan."
        
        import traceback
        traceback.print_exc()
        raise HTTPException(status_code=500, detail=error_msg)

@app.get("/history/{session_id}")
async def get_history(session_id: str):
    """Fetch chat history for a session (excludes system messages from UI)."""
    try:
        history = get_session_history(session_id)
        # Filter out system messages for the frontend
        ui_messages = [
            {"role": "user" if isinstance(m, HumanMessage) else "assistant", "content": m.content}
            for m in history.messages
            if not isinstance(m, SystemMessage)
        ]
        return {"history": ui_messages}
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


# --- 4. TOOL ADMIN ENDPOINTS ---

class ToolCreateRequest(BaseModel):
    name: str
    description: str
    endpoint_url: Optional[str] = None
    method: str = "GET"
    headers: dict = {}
    mock_data: dict = {}

@app.get("/tools")
async def list_tools():
    """List all registered tools (code-based + DB-configured)."""
    return {"tools": registry.list_tools_info()}

@app.post("/tools")
async def create_tool(req: ToolCreateRequest):
    print(f"[DEBUG] Creating tool: {req.name}")
    print(f"[DEBUG] Mock Data received: {req.mock_data}")
    try:
        with psycopg.connect(DB_URL) as conn:
            conn.execute(
                "INSERT INTO tools (name, description, endpoint_url, method, headers, mock_data) "
                "VALUES (%s, %s, %s, %s, %s::jsonb, %s::jsonb)",
                (req.name, req.description, req.endpoint_url, req.method, json.dumps(req.headers), json.dumps(req.mock_data))
            )
            conn.commit()

        # Reload DB tools and rebind LLM
        _reload_tools()
        return {"status": "created", "name": req.name}

    except psycopg.errors.UniqueViolation:
        raise HTTPException(status_code=409, detail=f"Tool '{req.name}' already exists.")
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

@app.delete("/tools/{tool_name}")
async def delete_tool(tool_name: str):
    """Remove a DB-configured tool (code-based tools cannot be removed)."""
    with psycopg.connect(DB_URL) as conn:
        result = conn.execute(
            "DELETE FROM tools WHERE name = %s", (tool_name,)
        )
        conn.commit()
        if result.rowcount == 0:
            raise HTTPException(status_code=404, detail=f"DB tool '{tool_name}' not found.")

    _reload_tools()
    return {"status": "deleted", "name": tool_name}

@app.post("/tools/reload")
async def reload_tools():
    """Reload DB tools and rebind the LLM."""
    _reload_tools()
    return {"status": "reloaded", "tools": registry.list_tools_info()}


def _reload_tools():
    """Internal: reload DB tools, refresh available_tools dict, rebind LLM."""
    global available_tools, llm

    registry.load_from_db(DB_URL)
    available_tools = registry.available_tools

    llm = ChatOpenAI(
        model=os.getenv("GEMINI_MODEL", "gemini-2.5-flash"),
        openai_api_key=os.getenv("GEMINI_API_KEY"),
        base_url=os.getenv("GEMINI_BASE_URL"),
        temperature=0
    ).bind_tools(registry.get_all_tools())

    print(f"[OK] Tools reloaded. Active: {list(available_tools.keys())}")


# --- 5. MOCK DATA (Removed as requested) ---


if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=8000)
