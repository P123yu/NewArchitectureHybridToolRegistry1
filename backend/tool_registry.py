"""
ToolRegistry — unified registry for code-based and DB-configured tools.

Usage:
    registry = ToolRegistry()
    registry.register(some_langchain_tool)      # code-based
    registry.load_from_db(db_url)               # DB API-wrapper tools
    registry.get_all_tools()                    # → list for LLM binding
    registry.available_tools                    # → dict for agent loop
"""

import os
import json
import psycopg
import requests
from langchain_core.tools import StructuredTool
from pydantic import BaseModel, Field


# ── DB schema bootstrap ────────────────────────────────────────
CREATE_TOOLS_TABLE = """
CREATE TABLE IF NOT EXISTS tools (
    id         SERIAL PRIMARY KEY,
    name       VARCHAR(100) UNIQUE NOT NULL,
    description TEXT NOT NULL,
    type       VARCHAR(20)  DEFAULT 'api',
    endpoint_url TEXT,
    method     VARCHAR(10)  DEFAULT 'GET',
    headers    JSONB        DEFAULT '{}',
    is_active  BOOLEAN      DEFAULT TRUE,
    mock_data  JSONB        DEFAULT '{}',
    created_at TIMESTAMP    DEFAULT NOW()
);
"""


def ensure_tools_table(db_url: str):
    """Create the tools table if it doesn't exist."""
    with psycopg.connect(db_url) as conn:
        conn.execute(CREATE_TOOLS_TABLE)
        conn.commit()
    print("[OK] 'tools' config table ready!")


# ── Dynamic tool factory ───────────────────────────────────────

class DynamicAPIInput(BaseModel):
    """Generic input schema for DB-configured API tools."""
    query: str = Field(description="The query or parameters to send to the API")


def _create_dynamic_api_tool(name: str, description: str, url: str | None,
                              method: str = "GET", headers: dict | None = None,
                              mock_data: dict | None = None):
    """
    Build a LangChain StructuredTool that either calls an API OR uses static mock data.
    """
    headers = headers or {}
    mock_lookup = mock_data or {}

    def _tool_logic(query: str) -> str:
        # 1. Try static mock data lookup first
        if mock_lookup:
            # Try exact match or case-insensitive match
            result = mock_lookup.get(query) or mock_lookup.get(query.lower())
            if result:
                return str(result)

        # 2. If no mock match and URL is provided, call the API
        if url and url.strip() and url.lower() != "internal" and url.lower() != "none":
            try:
                if method.upper() == "GET":
                    resp = requests.get(url, params={"q": query}, headers=headers, timeout=10)
                else:
                    resp = requests.request(
                        method.upper(), url,
                        json={"query": query},
                        headers=headers,
                        timeout=10,
                    )
                resp.raise_for_status()
                return resp.text
            except requests.RequestException as exc:
                return f"API call failed: {exc}"

        return f"Tool '{name}' has no data for query: {query}. (Check your Mock Data in the registry!)"

    return StructuredTool.from_function(
        func=_tool_logic,
        name=name,
        description=description,
        args_schema=DynamicAPIInput,
    )


# ── Registry class ─────────────────────────────────────────────

class ToolRegistry:
    """
    Hybrid tool registry.
    • Code-based tools  →  registered via .register()
    • DB-config tools   →  loaded via .load_from_db()
    """

    def __init__(self):
        self._code_tools: dict = {}   # name → tool (from Python code)
        self._db_tools: dict = {}     # name → tool (from database)

    # ── Code tools ──────────────────────────────────────────────

    def register(self, tool_obj):
        """Register a code-based LangChain tool."""
        self._code_tools[tool_obj.name] = tool_obj

    def register_many(self, tool_list: list):
        """Register multiple code-based tools at once."""
        for t in tool_list:
            self.register(t)

    # ── DB tools ────────────────────────────────────────────────

    def load_from_db(self, db_url: str):
        """
        Query the `tools` table and create dynamic LangChain tools
        for every active row.  Replaces any previously loaded DB tools.
        """
        self._db_tools.clear()

        with psycopg.connect(db_url) as conn:
            rows = conn.execute(
                "SELECT name, description, endpoint_url, method, headers, mock_data "
                "FROM tools WHERE is_active = TRUE"
            ).fetchall()

        for name, description, endpoint_url, method, headers_raw, mock_raw in rows:
            headers = headers_raw if isinstance(headers_raw, dict) else json.loads(headers_raw or "{}")
            mock_data = mock_raw if isinstance(mock_raw, dict) else json.loads(mock_raw or "{}")
            
            tool_obj = _create_dynamic_api_tool(
                name=name,
                description=description,
                url=endpoint_url,
                method=method,
                headers=headers,
                mock_data=mock_data
            )
            self._db_tools[name] = tool_obj

        if rows:
            print(f"[OK] Loaded {len(rows)} tool(s) from DB: {list(self._db_tools.keys())}")
        else:
            print("[OK] No DB-config tools found (table is empty).")

    # ── Accessors ───────────────────────────────────────────────

    def get_all_tools(self) -> list:
        """Return a flat list of all registered tools (code + DB)."""
        return list(self._code_tools.values()) + list(self._db_tools.values())

    @property
    def available_tools(self) -> dict:
        """Return a name→tool dict for the agent loop."""
        merged = {}
        merged.update(self._code_tools)
        merged.update(self._db_tools)
        return merged

    def list_tools_info(self) -> list[dict]:
        """Return a summary list for the /tools admin endpoint."""
        info = []
        for name, t in self._code_tools.items():
            info.append({"name": name, "source": "code", "description": t.description})
        
        # For DB tools, we want to know if they have mock data
        with psycopg.connect(os.getenv("DATABASE_URL")) as conn:
            db_extras = {r[0]: r[1] for r in conn.execute("SELECT name, mock_data FROM tools").fetchall()}

        for name, t in self._db_tools.items():
            info.append({
                "name": name, 
                "source": "db", 
                "description": t.description,
                "has_mock": bool(db_extras.get(name))
            })
        return info
