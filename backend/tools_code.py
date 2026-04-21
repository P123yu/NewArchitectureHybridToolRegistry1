"""
Code-based tools — complex logic that lives in Python code.
These are registered into the ToolRegistry at startup.
Add new code-based tools here and append them to CODE_TOOLS.
"""

from langchain.tools import tool


@tool
def get_weather(city: str) -> str:
    """Get current weather for a specific city. Input should be a city name."""
    weather_data = {
        "mumbai": "32°C, Sunny",
        "bangalore": "24°C, Pleasant",
        "delhi": "38°C, Hot",
        "new york": "15°C, Rainy"
    }
    return weather_data.get(city.lower(), f"Weather data for {city} is currently unavailable.")


@tool
def get_balance(user_id: str) -> str:
    """Fetch the account balance for a user. Input should be a numeric user ID (e.g., '123')."""
    balances = {
        "123": "₹10,500.25",
        "456": "₹2,000.00",
        "789": "₹50,000.00"
    }
    return balances.get(user_id, "User ID not found in system.")


# ── All code-based tools ──────────────────────────────────────
# Add any new @tool functions above, then append them here.
CODE_TOOLS = [get_weather, get_balance]
