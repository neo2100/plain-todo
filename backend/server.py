from dotenv import load_dotenv
from pathlib import Path
import os
import asyncio
import hashlib
import secrets
import smtplib
from email.message import EmailMessage
from urllib.parse import quote

ROOT_DIR = Path(__file__).parent
load_dotenv(ROOT_DIR / ".env")

from fastapi import FastAPI, APIRouter, HTTPException, Request, Response, Depends
from authlib.integrations.starlette_client import OAuth
from fastapi.responses import RedirectResponse
from starlette.middleware.cors import CORSMiddleware
from motor.motor_asyncio import AsyncIOMotorClient
import logging
from pydantic import BaseModel, EmailStr, Field
from typing import List, Optional
import uuid
import re
import bcrypt
import jwt
from pymongo.errors import DuplicateKeyError
from datetime import datetime, timezone, timedelta
from starlette.middleware.sessions import SessionMiddleware

# ---------------------------------------------------------------------------
# Config / DB
# ---------------------------------------------------------------------------
mongo_url = os.environ["MONGO_URL"]
client = AsyncIOMotorClient(mongo_url)
db = client[os.environ["DB_NAME"]]

JWT_ALGORITHM = "HS256"
JWT_ACCESS_TOKEN_TTL_SECONDS = int(
    os.environ.get("JWT_ACCESS_TOKEN_TTL_SECONDS", "604800")
)
if JWT_ACCESS_TOKEN_TTL_SECONDS <= 0:
    raise ValueError("JWT_ACCESS_TOKEN_TTL_SECONDS must be a positive integer.")
EMERGENT_SESSION_URL = (
    "https://demobackend.emergentagent.com/auth/v1/env/oauth/session-data"
)

app = FastAPI()
api_router = APIRouter(prefix="/api")

app.add_middleware(
    SessionMiddleware,
    secret_key=os.environ["SESSION_SECRET"],
    same_site="lax",
    https_only=True,
)

app.add_middleware(
    CORSMiddleware,
    allow_credentials=True,
    allow_origins=os.environ.get("CORS_ORIGINS", "*").split(","),
    allow_methods=["*"],
    allow_headers=["*"],
)

logging.basicConfig(
    level=logging.INFO, format="%(asctime)s - %(name)s - %(levelname)s - %(message)s"
)
logger = logging.getLogger(__name__)


def get_jwt_secret() -> str:
    return os.environ["JWT_SECRET"]


oauth = OAuth()

oauth.register(
    name="google",
    client_id=os.environ["GOOGLE_CLIENT_ID"],
    client_secret=os.environ["GOOGLE_CLIENT_SECRET"],
    server_metadata_url="https://accounts.google.com/.well-known/openid-configuration",
    client_kwargs={
        "scope": "openid email profile",
    },
)


# ---------------------------------------------------------------------------
# Auth helpers
# ---------------------------------------------------------------------------
def hash_password(password: str) -> str:
    return bcrypt.hashpw(password.encode("utf-8"), bcrypt.gensalt()).decode("utf-8")


def verify_password(plain: str, hashed: str) -> bool:
    try:
        return bcrypt.checkpw(plain.encode("utf-8"), hashed.encode("utf-8"))
    except Exception:
        return False


def create_access_token(user_id: str, email: str) -> str:
    payload = {
        "sub": user_id,
        "email": email,
        "exp": datetime.now(timezone.utc)
        + timedelta(seconds=JWT_ACCESS_TOKEN_TTL_SECONDS),
        "type": "access",
    }
    return jwt.encode(payload, get_jwt_secret(), algorithm=JWT_ALGORITHM)


COOKIE_SECURE = os.environ.get("COOKIE_SECURE", "true").lower() == "true"
COOKIE_SAMESITE = os.environ.get("COOKIE_SAMESITE", "none" if COOKIE_SECURE else "lax")


def set_auth_cookie(response: Response, name: str, value: str, max_age: int):
    response.set_cookie(
        key=name,
        value=value,
        httponly=True,
        secure=COOKIE_SECURE,
        samesite=COOKIE_SAMESITE,
        max_age=max_age,
        path="/",
    )


async def resolve_user(request: Request) -> Optional[dict]:
    # 1. Emergent Google session token
    session_token = request.cookies.get("session_token")
    if not session_token:
        auth_header = request.headers.get("Authorization", "")
        if auth_header.startswith("Bearer "):
            session_token = auth_header[7:]
    if session_token:
        sess = await db.user_sessions.find_one(
            {"session_token": session_token}, {"_id": 0}
        )
        if sess:
            expires_at = sess["expires_at"]
            if isinstance(expires_at, str):
                expires_at = datetime.fromisoformat(expires_at)
            if expires_at.tzinfo is None:
                expires_at = expires_at.replace(tzinfo=timezone.utc)
            if expires_at >= datetime.now(timezone.utc):
                user = await db.users.find_one(
                    {"user_id": sess["user_id"]}, {"_id": 0, "password_hash": 0}
                )
                if user:
                    return user

    # 2. JWT access token (email/password)
    token = request.cookies.get("access_token")
    if token:
        try:
            payload = jwt.decode(token, get_jwt_secret(), algorithms=[JWT_ALGORITHM])
            if payload.get("type") == "access":
                user = await db.users.find_one(
                    {"user_id": payload["sub"]}, {"_id": 0, "password_hash": 0}
                )
                if user:
                    return user
        except jwt.InvalidTokenError:
            pass
    return None


async def get_current_user(request: Request) -> dict:
    user = await resolve_user(request)
    if not user:
        raise HTTPException(status_code=401, detail="Not authenticated")
    return user


# ---------------------------------------------------------------------------
# Models
# ---------------------------------------------------------------------------
class RegisterInput(BaseModel):
    email: EmailStr
    password: str = Field(min_length=6)
    name: Optional[str] = None


class LoginInput(BaseModel):
    email: EmailStr
    password: str


class DayInput(BaseModel):
    content: str = ""


class BacklogItem(BaseModel):
    id: str = Field(default_factory=lambda: uuid.uuid4().hex[:10])
    text: str
    done: bool = False
    notes: str = ""
    type: str = "task"


class BacklogInput(BaseModel):
    items: List[BacklogItem] = []


class SettingsInput(BaseModel):
    rollover_enabled: bool = True
    carry_weekdays: List[int] = [0, 1, 2, 3, 4, 5, 6]
    carry_completed: bool = False
    interval_mode: str = "daily"  # daily | weekly | custom
    interval_days: int = 1


class SpaceInput(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    template: str = "task_management"
    carry_weekdays: List[int] = [0, 1, 2, 3, 4, 5, 6]
    carry_completed: bool = False


class SpaceNameInput(BaseModel):
    name: str = Field(min_length=1, max_length=80)


class SpaceShareInput(BaseModel):
    email: EmailStr
    role: str = "editor"


class SpaceMemberRoleInput(BaseModel):
    role: str


class SpaceOwnershipInput(BaseModel):
    user_id: str = Field(min_length=1)


class SpaceInvitationCancelInput(BaseModel):
    email: EmailStr


class InvitationAcceptInput(BaseModel):
    token: str = Field(min_length=20, max_length=200)


def public_user(u: dict) -> dict:
    return {
        "user_id": u["user_id"],
        "email": u["email"],
        "name": u.get("name"),
        "picture": u.get("picture"),
    }


# ---------------------------------------------------------------------------
# Auth endpoints
# ---------------------------------------------------------------------------
@api_router.post("/auth/register")
async def register(body: RegisterInput, response: Response):
    email = body.email.lower().strip()
    if await db.users.find_one({"email": email}):
        raise HTTPException(
            status_code=400, detail="An account with this email already exists."
        )
    user_id = f"user_{uuid.uuid4().hex[:12]}"
    await db.users.insert_one(
        {
            "user_id": user_id,
            "email": email,
            "name": body.name or email.split("@")[0],
            "password_hash": hash_password(body.password),
            "picture": None,
            "created_at": datetime.now(timezone.utc).isoformat(),
        }
    )
    await ensure_personal_space(user_id)
    token = create_access_token(user_id, email)
    set_auth_cookie(response, "access_token", token, JWT_ACCESS_TOKEN_TTL_SECONDS)
    user = await db.users.find_one({"user_id": user_id}, {"_id": 0, "password_hash": 0})
    return public_user(user)


@api_router.post("/auth/login")
async def login(body: LoginInput, response: Response):
    email = body.email.lower().strip()
    user = await db.users.find_one({"email": email})
    if (
        not user
        or not user.get("password_hash")
        or not verify_password(body.password, user["password_hash"])
    ):
        raise HTTPException(status_code=401, detail="Invalid email or password.")
    token = create_access_token(user["user_id"], email)
    set_auth_cookie(response, "access_token", token, JWT_ACCESS_TOKEN_TTL_SECONDS)
    return public_user(user)


@api_router.get("/auth/google/login")
async def google_login(request: Request):
    redirect_uri = f"{os.environ['REACT_APP_BACKEND_URL']}" "/api/auth/google/callback"

    return await oauth.google.authorize_redirect(
        request,
        redirect_uri,
    )


@api_router.get("/auth/google/callback")
async def google_callback(request: Request):
    token = await oauth.google.authorize_access_token(request)

    user_info = token["userinfo"]

    google_id = user_info["sub"]
    email = user_info["email"].lower().strip()
    name = user_info.get("name")
    picture = user_info.get("picture")

    existing = await db.users.find_one({"google_id": google_id})

    if existing:
        user_id = existing["user_id"]

        await db.users.update_one(
            {"user_id": user_id},
            {
                "$set": {
                    "name": name,
                    "picture": picture,
                }
            },
        )

    else:
        # Also check email so Google login can be associated
        # with an existing password account.
        existing_by_email = await db.users.find_one({"email": email})

        if existing_by_email:
            user_id = existing_by_email["user_id"]

            await db.users.update_one(
                {"user_id": user_id},
                {
                    "$set": {
                        "google_id": google_id,
                        "name": name,
                        "picture": picture,
                    }
                },
            )

        else:
            user_id = f"user_{uuid.uuid4().hex[:12]}"

            await db.users.insert_one(
                {
                    "user_id": user_id,
                    "email": email,
                    "name": name or email.split("@")[0],
                    "picture": picture,
                    "password_hash": None,
                    "google_id": google_id,
                    "created_at": datetime.now(timezone.utc).isoformat(),
                }
            )

    await ensure_personal_space(user_id)

    # Create YOUR normal application token.
    token = create_access_token(user_id, email)

    response = RedirectResponse(url=f"{os.environ['FRONTEND_URL']}/")

    set_auth_cookie(
        response,
        "access_token",
        token,
        JWT_ACCESS_TOKEN_TTL_SECONDS,
    )

    return response


@api_router.post("/auth/logout")
async def logout(request: Request, response: Response):
    session_token = request.cookies.get("session_token")
    if session_token:
        await db.user_sessions.delete_one({"session_token": session_token})
    response.delete_cookie(
        "access_token", path="/", secure=COOKIE_SECURE, samesite=COOKIE_SAMESITE
    )
    response.delete_cookie(
        "session_token", path="/", secure=COOKIE_SECURE, samesite=COOKIE_SAMESITE
    )
    return {"ok": True}


@api_router.get("/auth/me")
async def me(request: Request, user: dict = Depends(get_current_user)):
    expires_at = None
    token = request.cookies.get("access_token")
    if token:
        try:
            payload = jwt.decode(token, get_jwt_secret(), algorithms=[JWT_ALGORITHM])
            expires_at = datetime.fromtimestamp(
                payload["exp"], timezone.utc
            ).isoformat()
        except (jwt.InvalidTokenError, KeyError, TypeError, ValueError):
            pass
    return {**public_user(user), "expires_at": expires_at}


# ---------------------------------------------------------------------------
# Rollover logic
# ---------------------------------------------------------------------------
TASK_RE = re.compile(r"^\s*\[( |x|X)\]")


def _is_task(line: str) -> bool:
    return bool(TASK_RE.match(line))


def _is_open_task(line: str) -> bool:
    return bool(re.match(r"^\s*\[\s\]", line))


def _is_done_task(line: str) -> bool:
    return bool(re.match(r"^\s*\[[xX]\]", line))


def _is_heading(line: str) -> bool:
    return line.lstrip(" \t").startswith("#")


def _indent_of(line: str) -> int:
    stripped = line.lstrip(" \t")
    raw = line[: len(line) - len(stripped)]
    return raw.replace("\t", "  ").count("  ")


def extract_open_task_blocks(content: str, include_completed: bool = False):
    """
    Extract eligible task blocks while preserving their original order.

    A block starts with an open task (or a completed task when enabled) and includes lines until:
      - another task at the same or shallower indentation
      - a heading

    Example:

        [ ] Add new feature
          [ ] subtask 1
          - some note

    becomes one block.
    """
    lines = content.splitlines()
    blocks = []

    i = 0
    n = len(lines)

    while i < n:
        line = lines[i]

        if not (_is_open_task(line) or (include_completed and _is_done_task(line))):
            i += 1
            continue

        indent = _indent_of(line)
        block = [line]
        i += 1

        while i < n:
            nxt = lines[i]

            if _is_heading(nxt):
                break

            if _is_task(nxt) and _indent_of(nxt) <= indent:
                break

            block.append(nxt)
            i += 1

        blocks.append(block)

    return blocks


def _section_name(line: str) -> str:
    """
    Return a normalized section name.

    '# Plain ToDo improvements' -> '# Plain ToDo improvements'
    """
    return line.strip()


def _collect_open_tasks_by_section(documents, include_completed: bool = False):
    """
    Collect eligible task blocks from documents, optionally including completed tasks.

    Returns:

        [
            {
                "section": "# Section A",
                "blocks": [...]
            },
            ...
        ]

    Section order is the order in which sections/tasks are first encountered
    while walking from oldest -> newest day.

    Tasks within a section retain their original order.
    """

    sections = {}
    section_order = []

    for doc in documents:
        content = doc.get("content", "")
        lines = content.splitlines()

        current_section = None
        i = 0

        while i < len(lines):
            line = lines[i]

            # A heading changes the current section.
            if _is_heading(line):
                current_section = _section_name(line)

                if current_section not in sections:
                    sections[current_section] = []
                    section_order.append(current_section)

                i += 1
                continue

            # Ignore tasks that are not eligible for carry-over.
            if not (_is_open_task(line) or (include_completed and _is_done_task(line))):
                i += 1
                continue

            indent = _indent_of(line)
            block = [line]
            i += 1

            # Capture the complete task block.
            while i < len(lines):
                nxt = lines[i]

                if _is_heading(nxt):
                    break

                if _is_task(nxt) and _indent_of(nxt) <= indent:
                    break

                block.append(nxt)
                i += 1

            if current_section not in sections:
                sections[current_section] = []
                section_order.append(current_section)

            sections[current_section].append(block)

    return [
        {
            "section": section,
            "blocks": sections[section],
        }
        for section in section_order
    ]


def _task_key(block):
    """
    Return a normalized key used for duplicate detection.

    Currently the complete task block is used.

    This means:

        [ ] Task A

    and:

        [ ] Task A
          note

    are considered different.

    If you want duplicate detection based only on the task title,
    change this function later.
    """
    return "\n".join(line.rstrip() for line in block).strip()


def _build_rollover_content(section_groups):
    """
    Build text for the rollover while preserving section/task order.
    """

    output = []

    for group in section_groups:
        section = group["section"]
        blocks = group["blocks"]

        if not blocks:
            continue

        # Add section heading for named sections.
        if section:
            if output:
                output.append("")

            output.append(section)

        for block in blocks:
            output.extend(block)

    return "\n".join(output).strip()


def _merge_rollover_content(today_content, section_groups):
    lines = today_content.splitlines()

    for group in section_groups:
        blocks = group["blocks"]
        if not blocks:
            continue

        section = group["section"]
        task_lines = [line for block in blocks for line in block]
        if not section:
            if lines and lines[-1].strip():
                lines.append("")
            lines.extend(task_lines)
            continue

        normalized_section = section.lstrip("#").strip().casefold()
        heading_index = next(
            (
                index
                for index, line in enumerate(lines)
                if _is_heading(line)
                and _section_name(line).lstrip("#").strip().casefold() == normalized_section
            ),
            -1,
        )

        if heading_index < 0:
            if lines and lines[-1].strip():
                lines.append("")
            lines.extend([section, *task_lines])
            continue

        section_end = heading_index + 1
        while section_end < len(lines) and not _is_heading(lines[section_end]):
            section_end += 1
        while section_end > heading_index + 1 and not lines[section_end - 1].strip():
            section_end -= 1
        lines[section_end:section_end] = task_lines

    return "\n".join(lines).strip()


async def roll_over(
    space_id: str,
    owner_id: str,
    today: str,
    days: int,
    carry_completed: bool = False,
):
    """
    Copy open tasks from the previous `days` calendar days into today.

    IMPORTANT:
      - Previous days are never modified.
      - Tasks are grouped by section.
      - Original order is preserved as much as possible.
      - Existing today content is preserved.
      - Duplicate tasks are not added.

    Example:

        roll_over(space_id, owner_id, "2026-08-29", 3)

    looks at:

        2026-08-28
        2026-08-27
        2026-08-26

    and merges their open tasks into 2026-08-29.
    """

    days = max(1, int(days))

    today_dt = datetime.strptime(today, "%Y-%m-%d")

    start_dt = today_dt - timedelta(days=days)

    # A user may not open the board every day. Extend the window to the most
    # recent saved day so an empty date gap does not hide the last day's tasks.
    latest_day = await db.days.find_one(
        {
            "space_id": space_id,
            "date": {"$lt": today},
        },
        {
            "_id": 0,
            "date": 1,
        },
        sort=[("date", -1)],
    )
    if latest_day and latest_day["date"] < start_dt.strftime("%Y-%m-%d"):
        start_dt = datetime.strptime(latest_day["date"], "%Y-%m-%d")
        days = (today_dt - start_dt).days

    start_date = start_dt.strftime("%Y-%m-%d")

    # Get the requested historical window.
    cursor = db.days.find(
        {
            "space_id": space_id,
            "date": {
                "$gte": start_date,
                "$lt": today,
            },
        },
        {
            "_id": 0,
            "date": 1,
            "content": 1,
        },
    ).sort("date", 1)

    previous_days = await cursor.to_list(days)

    if not previous_days:
        return {
            "rolled_over": False,
            "days": days,
            "tasks_added": 0,
        }

    # ---------------------------------------------------------
    # Read today's content.
    # ---------------------------------------------------------

    today_doc = await db.days.find_one(
        {
            "space_id": space_id,
            "date": today,
        },
        {
            "_id": 0,
            "content": 1,
        },
    )

    today_content = today_doc.get("content", "") if today_doc else ""

    # ---------------------------------------------------------
    # Collect existing today's task keys.
    #
    # This prevents us from adding a task that already exists.
    # ---------------------------------------------------------

    existing_today_blocks = extract_open_task_blocks(today_content, carry_completed)

    existing_keys = {_task_key(block) for block in existing_today_blocks}

    # ---------------------------------------------------------
    # Collect historical open tasks grouped by section.
    # ---------------------------------------------------------

    section_groups = _collect_open_tasks_by_section(previous_days, carry_completed)

    added = 0

    for group in section_groups:
        unique_blocks = []

        for block in group["blocks"]:
            key = _task_key(block)

            if not key:
                continue

            if key in existing_keys:
                continue

            # Also prevent the same task from being copied twice
            # when it appears on multiple historical days.
            if key in {_task_key(b) for b in unique_blocks}:
                continue

            unique_blocks.append(block)
            existing_keys.add(key)
            added += 1

        group["blocks"] = unique_blocks

    if added == 0:
        return {
            "rolled_over": False,
            "days": days,
            "tasks_added": 0,
        }

    merged_content = _merge_rollover_content(today_content, section_groups)

    await _upsert_day(
        space_id,
        today,
        merged_content,
        owner_id,
    )

    return {
        "rolled_over": True,
        "days": days,
        "tasks_added": added,
    }


def get_rollover_days(settings: dict, today: str):
    """
    Decide whether rollover should happen today.

    Returns:
        number of days to roll over
        or None if rollover should not happen.

    This function does NOT modify the database.
    """

    if not settings.get("rollover_enabled", True):
        return None

    today_dt = datetime.strptime(today, "%Y-%m-%d")

    # ---------------------------------------------------------
    # Allowed weekdays
    # ---------------------------------------------------------

    carry_weekdays = settings.get(
        "carry_weekdays",
        [0, 1, 2, 3, 4, 5, 6],
    )

    try:
        carry_weekdays = {int(day) for day in carry_weekdays if 0 <= int(day) <= 6}
    except (TypeError, ValueError):
        carry_weekdays = {0, 1, 2, 3, 4, 5, 6}

    if today_dt.weekday() not in carry_weekdays:
        return None

    # ---------------------------------------------------------
    # Don't run twice today.
    # ---------------------------------------------------------

    last_rollover_date = settings.get("last_rollover_date")

    if last_rollover_date == today:
        return None

    # ---------------------------------------------------------
    # Determine interval.
    # ---------------------------------------------------------

    mode = (settings.get("interval_mode") or "daily").lower()

    if mode == "weekly":
        interval_days = 7

    elif mode == "custom":
        interval_days = max(
            1,
            int(settings.get("interval_days") or 1),
        )

    else:
        interval_days = 1

    # ---------------------------------------------------------
    # First rollover.
    # ---------------------------------------------------------

    if not last_rollover_date:
        return interval_days

    try:
        last_dt = datetime.strptime(
            last_rollover_date,
            "%Y-%m-%d",
        )
    except (TypeError, ValueError):
        return interval_days

    elapsed = (today_dt - last_dt).days

    if elapsed < interval_days:
        return None

    return interval_days


async def maybe_roll_over(
    space_id: str,
    owner_id: str,
    today: str,
    settings: dict,
):
    days = get_rollover_days(
        settings=settings,
        today=today,
    )

    if days is None:
        return {
            "rolled_over": False,
            "days": 0,
            "tasks_added": 0,
        }

    result = await roll_over(
        space_id=space_id,
        owner_id=owner_id,
        today=today,
        days=days,
        carry_completed=settings.get("carry_completed", False),
    )

    await db.settings.update_one(
        {"space_id": space_id},
        {
            "$set": {
                "last_rollover_date": today,
                "user_id": owner_id,
            }
        },
        upsert=True,
    )

    return result


# ---------------------------------------------------------------------------
# Board endpoints
# ---------------------------------------------------------------------------
DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")


def valid_date(date: str) -> bool:
    if not DATE_RE.match(date):
        return False
    try:
        datetime.strptime(date, "%Y-%m-%d")
        return True
    except ValueError:
        return False


DEFAULT_SETTINGS = {
    "rollover_enabled": True,
    "carry_weekdays": [0, 1, 2, 3, 4, 5, 6],
    "carry_completed": False,
    "interval_mode": "daily",
    "interval_days": 1,
}


def effective_settings(doc: dict) -> dict:
    """
    Merge stored settings with defaults.

    Keeps last_rollover_date available internally, but it is not part
    of DEFAULT_SETTINGS because it is runtime/state information rather
    than a user-configurable setting.
    """
    doc = doc or {}

    s = dict(DEFAULT_SETTINGS)

    # Legacy migration from the old rollover_mode field.
    if "rollover_enabled" not in doc and "rollover_mode" in doc:
        if doc["rollover_mode"] == "workdays":
            s["carry_weekdays"] = [0, 1, 2, 3, 4]

    for key in DEFAULT_SETTINGS:
        if key in doc and doc[key] is not None:
            s[key] = doc[key]

    s["last_rollover_date"] = doc.get("last_rollover_date")

    return s


async def ensure_personal_space(user_id: str) -> dict:
    space = await db.spaces.find_one(
        {"owner_id": user_id, "is_default": True},
        {"_id": 0},
    )
    if not space:
        candidate = {
            "space_id": f"space_{uuid.uuid4().hex[:16]}",
            "name": "Personal",
            "owner_id": user_id,
            "is_default": True,
            "legacy_data_migrated": False,
            "created_at": datetime.now(timezone.utc).isoformat(),
        }
        try:
            await db.spaces.insert_one(candidate)
            space = candidate
        except DuplicateKeyError:
            space = await db.spaces.find_one(
                {"owner_id": user_id, "is_default": True},
                {"_id": 0},
            )

    await db.space_members.update_one(
        {"space_id": space["space_id"], "user_id": user_id},
        {
            "$setOnInsert": {
                "space_id": space["space_id"],
                "user_id": user_id,
                "role": "owner",
                "joined_at": datetime.now(timezone.utc).isoformat(),
            }
        },
        upsert=True,
    )

    if not space.get("legacy_data_migrated"):
        for collection in (db.days, db.backlog, db.settings):
            await collection.update_many(
                {"user_id": user_id, "space_id": {"$exists": False}},
                {"$set": {"space_id": space["space_id"]}},
            )
        await db.spaces.update_one(
            {"space_id": space["space_id"]},
            {"$set": {"legacy_data_migrated": True}},
        )
    space["role"] = "owner"
    return space


async def get_accessible_space(user_id: str, space_id: Optional[str] = None) -> dict:
    if not space_id:
        return await ensure_personal_space(user_id)

    membership = await db.space_members.find_one(
        {"space_id": space_id, "user_id": user_id},
        {"_id": 0},
    )
    if not membership:
        raise HTTPException(status_code=404, detail="Space not found")
    space = await db.spaces.find_one({"space_id": space_id}, {"_id": 0})
    if not space:
        raise HTTPException(status_code=404, detail="Space not found")
    space["role"] = membership["role"]
    return space


def require_space_write_access(space: dict):
    if space.get("role") not in ("owner", "manager", "editor"):
        raise HTTPException(status_code=403, detail="This Space is read-only")


def require_space_management_access(space: dict):
    if space.get("role") not in ("owner", "manager"):
        raise HTTPException(status_code=403, detail="Only the Space owner or a manager can manage access")


def require_space_owner(space: dict):
    if space.get("role") != "owner":
        raise HTTPException(status_code=403, detail="Only the Space owner can manage this Space")


def get_space_invitation_email_config() -> dict:
    host = os.environ.get("SMTP_HOST")
    from_email = os.environ.get("SMTP_FROM_EMAIL")
    if not host or not host.strip() or not from_email or not from_email.strip():
        raise HTTPException(
            status_code=503,
            detail=(
                "Email invitations are unavailable because SMTP is not configured. "
                "Set SMTP_HOST and SMTP_FROM_EMAIL."
            ),
        )

    try:
        port = int(os.environ.get("SMTP_PORT", "587"))
    except ValueError:
        port = 0
    if not 1 <= port <= 65535:
        raise HTTPException(
            status_code=503,
            detail="Email invitations are unavailable because SMTP_PORT must be between 1 and 65535.",
        )

    tls_setting = os.environ.get("SMTP_USE_TLS", "true").strip().lower()
    if tls_setting not in ("true", "false"):
        raise HTTPException(
            status_code=503,
            detail="Email invitations are unavailable because SMTP_USE_TLS must be true or false.",
        )

    username = os.environ.get("SMTP_USERNAME", "").strip()
    password = os.environ.get("SMTP_PASSWORD", "")
    if bool(username) != bool(password):
        raise HTTPException(
            status_code=503,
            detail="Email invitations are unavailable because SMTP_USERNAME and SMTP_PASSWORD must both be set.",
        )

    return {
        "host": host.strip(),
        "port": port,
        "from_email": from_email.strip(),
        "use_tls": tls_setting == "true",
        "username": username,
        "password": password,
    }


def send_space_invitation_email(
    email: str, space_name: str, invite_url: str, config: dict
):
    message = EmailMessage()
    message["Subject"] = f"Invitation to collaborate on {space_name}"
    message["From"] = config["from_email"]
    message["To"] = email
    message.set_content(
        f"You've been invited to the Plain Todo Space \"{space_name}\".\n\n"
        f"Create an account or sign in with this email address to join:\n{invite_url}\n\n"
        "This invitation expires in 7 days."
    )

    with smtplib.SMTP(config["host"], config["port"], timeout=15) as smtp:
        if config["use_tls"]:
            smtp.starttls()
        if config["username"]:
            smtp.login(config["username"], config["password"])
        smtp.send_message(message)


@api_router.get("/spaces")
async def list_spaces(user: dict = Depends(get_current_user)):
    uid = user["user_id"]
    await ensure_personal_space(uid)
    memberships = await db.space_members.find(
        {"user_id": uid}, {"_id": 0, "space_id": 1, "role": 1}
    ).to_list(1000)
    space_ids = [membership["space_id"] for membership in memberships]
    spaces = await db.spaces.find(
        {"space_id": {"$in": space_ids}}, {"_id": 0}
    ).sort("created_at", 1).to_list(1000)
    roles = {membership["space_id"]: membership["role"] for membership in memberships}
    shared_memberships = await db.space_members.find(
        {"space_id": {"$in": space_ids}},
        {"_id": 0, "space_id": 1, "user_id": 1},
    ).to_list(10000)
    owners = {space["space_id"]: space["owner_id"] for space in spaces}
    shared_space_ids = {
        membership["space_id"]
        for membership in shared_memberships
        if membership["user_id"] != owners.get(membership["space_id"])
    }
    pending_invitations = await db.space_invitations.find(
        {"space_id": {"$in": space_ids}}, {"_id": 0, "space_id": 1}
    ).to_list(10000)
    shared_space_ids.update(
        invitation["space_id"] for invitation in pending_invitations
    )
    return {
        "spaces": [
            {
                "space_id": space["space_id"],
                "name": space["name"],
                "owner_id": space["owner_id"],
                "is_default": space.get("is_default", False),
                "template": space.get("template", "task_management"),
                "role": roles[space["space_id"]],
                "shared": space["space_id"] in shared_space_ids,
            }
            for space in spaces
        ]
    }


@api_router.post("/spaces/{space_id}/share")
async def share_space(
    space_id: str,
    body: SpaceShareInput,
    user: dict = Depends(get_current_user),
):
    space = await get_accessible_space(user["user_id"], space_id)
    require_space_management_access(space)
    if body.role not in ("editor", "manager"):
        raise HTTPException(status_code=400, detail="Invalid Space role")
    if space["role"] == "manager" and body.role != "editor":
        raise HTTPException(status_code=403, detail="Managers can only share a Space as an editor")

    email = str(body.email).lower().strip()
    if email == user["email"].lower():
        raise HTTPException(status_code=400, detail="You already have access to this Space")
    invited_user = await db.users.find_one({"email": email}, {"_id": 0, "user_id": 1})
    if invited_user:
        await db.space_members.update_one(
            {"space_id": space_id, "user_id": invited_user["user_id"]},
            {
                "$setOnInsert": {
                    "space_id": space_id,
                    "user_id": invited_user["user_id"],
                    "role": body.role,
                    "joined_at": datetime.now(timezone.utc).isoformat(),
                }
            },
            upsert=True,
        )
        await db.space_invitations.delete_one({"space_id": space_id, "email": email})
        return {"status": "shared", "email": email}

    frontend_url = os.environ.get("FRONTEND_URL", "").rstrip("/")
    if not frontend_url:
        raise HTTPException(
            status_code=503,
            detail=(
                "Email invitations are unavailable because FRONTEND_URL is not configured."
            ),
        )
    email_config = get_space_invitation_email_config()

    token = secrets.token_urlsafe(32)
    token_hash = hashlib.sha256(token.encode("utf-8")).hexdigest()
    now = datetime.now(timezone.utc)
    invitation_filter = {"space_id": space_id, "email": email}
    previous_invitation = await db.space_invitations.find_one(
        invitation_filter, {"_id": 0}
    )
    invitation = {
        "space_id": space_id,
        "email": email,
        "invited_by": user["user_id"],
        "role": body.role,
        "token_hash": token_hash,
        "created_at": now.isoformat(),
        "expires_at": (now + timedelta(days=7)).isoformat(),
    }
    await db.space_invitations.update_one(
        invitation_filter,
        {"$set": invitation},
        upsert=True,
    )
    invite_url = f"{frontend_url}/login#invite={quote(token)}"
    issued_invitation_filter = {**invitation_filter, "token_hash": token_hash}
    try:
        await asyncio.to_thread(
            send_space_invitation_email,
            email,
            space["name"],
            invite_url,
            email_config,
        )
    except (OSError, smtplib.SMTPException, ValueError):
        logger.exception("Failed to send Space invitation email")
        if previous_invitation:
            await db.space_invitations.replace_one(
                issued_invitation_filter, previous_invitation
            )
        else:
            await db.space_invitations.delete_one(issued_invitation_filter)
        raise HTTPException(
            status_code=502,
            detail="Could not send the invitation email. Check the SMTP configuration and try again.",
        )
    return {"status": "invited", "email": email}


@api_router.get("/spaces/{space_id}/members")
async def list_space_members(
    space_id: str,
    user: dict = Depends(get_current_user),
):
    space = await get_accessible_space(user["user_id"], space_id)
    require_space_management_access(space)
    memberships = await db.space_members.find(
        {"space_id": space_id}, {"_id": 0, "user_id": 1, "role": 1, "joined_at": 1}
    ).to_list(1000)
    user_ids = [member["user_id"] for member in memberships]
    users = await db.users.find(
        {"user_id": {"$in": user_ids}}, {"_id": 0, "user_id": 1, "email": 1, "name": 1}
    ).to_list(1000)
    users_by_id = {member["user_id"]: member for member in users}
    invitations = await db.space_invitations.find(
        {"space_id": space_id},
        {"_id": 0, "email": 1, "role": 1, "expires_at": 1, "invited_by": 1},
    ).to_list(1000)
    return {
        "members": [
            {
                **users_by_id.get(member["user_id"], {"user_id": member["user_id"]}),
                "role": member["role"],
                "joined_at": member.get("joined_at"),
            }
            for member in memberships
        ],
        "invitations": invitations,
    }


@api_router.put("/spaces/{space_id}")
async def rename_space(
    space_id: str,
    body: SpaceNameInput,
    user: dict = Depends(get_current_user),
):
    space = await get_accessible_space(user["user_id"], space_id)
    require_space_owner(space)
    name = body.name.strip()
    if not name:
        raise HTTPException(status_code=400, detail="Space name cannot be empty")
    await db.spaces.update_one({"space_id": space_id}, {"$set": {"name": name}})
    return {"space_id": space_id, "name": name}


@api_router.delete("/spaces/{space_id}")
async def delete_space(
    space_id: str,
    user: dict = Depends(get_current_user),
):
    space = await get_accessible_space(user["user_id"], space_id)
    require_space_owner(space)
    if space.get("is_default"):
        raise HTTPException(status_code=400, detail="The Personal Space cannot be deleted")
    for collection in (db.days, db.backlog, db.settings, db.space_invitations, db.space_members):
        await collection.delete_many({"space_id": space_id})
    await db.spaces.delete_one({"space_id": space_id})
    return {"deleted": True, "space_id": space_id}


@api_router.put("/spaces/{space_id}/members/{member_user_id}")
async def update_space_member_role(
    space_id: str,
    member_user_id: str,
    body: SpaceMemberRoleInput,
    user: dict = Depends(get_current_user),
):
    space = await get_accessible_space(user["user_id"], space_id)
    require_space_owner(space)
    if body.role not in ("editor", "manager"):
        raise HTTPException(status_code=400, detail="Member role must be editor or manager")
    if member_user_id == space["owner_id"]:
        raise HTTPException(status_code=400, detail="Transfer ownership to change the owner's role")
    result = await db.space_members.update_one(
        {"space_id": space_id, "user_id": member_user_id, "role": {"$ne": "owner"}},
        {"$set": {"role": body.role}},
    )
    if not result.matched_count:
        raise HTTPException(status_code=404, detail="Space member not found")
    return {"user_id": member_user_id, "role": body.role}


@api_router.delete("/spaces/{space_id}/members/{member_user_id}")
async def remove_space_member(
    space_id: str,
    member_user_id: str,
    user: dict = Depends(get_current_user),
):
    space = await get_accessible_space(user["user_id"], space_id)
    require_space_management_access(space)
    if member_user_id == space["owner_id"]:
        raise HTTPException(status_code=400, detail="The owner cannot be removed")
    member = await db.space_members.find_one(
        {"space_id": space_id, "user_id": member_user_id}, {"_id": 0, "role": 1}
    )
    if not member or (space["role"] == "manager" and member["role"] != "editor"):
        raise HTTPException(status_code=404, detail="Space member not found")
    member_filter = {"space_id": space_id, "user_id": member_user_id}
    if space["role"] == "manager":
        member_filter["role"] = "editor"
    await db.space_members.delete_one(member_filter)
    return {"removed": True, "user_id": member_user_id}


@api_router.post("/spaces/{space_id}/invitations/cancel")
async def cancel_space_invitation(
    space_id: str,
    body: SpaceInvitationCancelInput,
    user: dict = Depends(get_current_user),
):
    space = await get_accessible_space(user["user_id"], space_id)
    require_space_management_access(space)
    invitation_filter = {"space_id": space_id, "email": str(body.email).lower()}
    if space["role"] == "manager":
        invitation_filter["invited_by"] = user["user_id"]
    result = await db.space_invitations.delete_one(invitation_filter)
    if not result.deleted_count:
        raise HTTPException(status_code=404, detail="Invitation not found")
    return {"cancelled": True, "email": str(body.email).lower()}


@api_router.post("/spaces/{space_id}/transfer-ownership")
async def transfer_space_ownership(
    space_id: str,
    body: SpaceOwnershipInput,
    user: dict = Depends(get_current_user),
):
    space = await get_accessible_space(user["user_id"], space_id)
    require_space_owner(space)
    if space.get("is_default"):
        raise HTTPException(status_code=400, detail="Ownership of the Personal Space cannot be transferred")
    if body.user_id == user["user_id"]:
        raise HTTPException(status_code=400, detail="You already own this Space")
    new_owner = await db.space_members.find_one(
        {"space_id": space_id, "user_id": body.user_id, "role": {"$in": ["editor", "manager"]}},
        {"_id": 0},
    )
    if not new_owner:
        raise HTTPException(status_code=404, detail="The new owner must already be a Space member")
    update = await db.spaces.update_one(
        {"space_id": space_id, "owner_id": user["user_id"]},
        {"$set": {"owner_id": body.user_id}},
    )
    if not update.modified_count:
        raise HTTPException(status_code=409, detail="Space ownership has changed; reload and try again")
    await db.space_members.update_one(
        {"space_id": space_id, "user_id": body.user_id},
        {"$set": {"role": "owner"}},
    )
    await db.space_members.update_one(
        {"space_id": space_id, "user_id": user["user_id"]},
        {"$set": {"role": "manager"}},
    )
    return {"owner_id": body.user_id, "former_owner_role": "manager"}


@api_router.post("/spaces/invitations/preview")
async def preview_space_invitation(body: InvitationAcceptInput):
    token = body.token
    token_hash = hashlib.sha256(token.encode("utf-8")).hexdigest()
    invitation = await db.space_invitations.find_one(
        {"token_hash": token_hash}, {"_id": 0}
    )
    if not invitation:
        raise HTTPException(status_code=404, detail="Invitation not found or expired")
    if invitation["expires_at"] < datetime.now(timezone.utc).isoformat():
        await db.space_invitations.delete_one({"token_hash": token_hash})
        raise HTTPException(status_code=410, detail="Invitation has expired")
    space = await db.spaces.find_one(
        {"space_id": invitation["space_id"]}, {"_id": 0, "name": 1}
    )
    if not space:
        raise HTTPException(status_code=404, detail="Space no longer exists")
    return {"email": invitation["email"], "space_name": space["name"]}


@api_router.post("/spaces/invitations/accept")
async def accept_space_invitation(
    body: InvitationAcceptInput,
    user: dict = Depends(get_current_user),
):
    token_hash = hashlib.sha256(body.token.encode("utf-8")).hexdigest()
    invitation = await db.space_invitations.find_one(
        {"token_hash": token_hash}, {"_id": 0}
    )
    if not invitation:
        raise HTTPException(status_code=404, detail="Invitation not found or expired")
    if invitation["expires_at"] < datetime.now(timezone.utc).isoformat():
        await db.space_invitations.delete_one({"token_hash": token_hash})
        raise HTTPException(status_code=410, detail="Invitation has expired")
    if user["email"].lower() != invitation["email"].lower():
        raise HTTPException(
            status_code=403,
            detail=f"This invitation was sent to {invitation['email']}. Sign in with that email.",
        )
    space = await db.spaces.find_one(
        {"space_id": invitation["space_id"]}, {"_id": 0, "space_id": 1}
    )
    if not space:
        raise HTTPException(status_code=404, detail="Space no longer exists")
    await db.space_members.update_one(
        {"space_id": invitation["space_id"], "user_id": user["user_id"]},
        {
            "$setOnInsert": {
                "space_id": invitation["space_id"],
                "user_id": user["user_id"],
                "role": invitation.get("role", "editor"),
                "joined_at": datetime.now(timezone.utc).isoformat(),
            }
        },
        upsert=True,
    )
    await db.space_invitations.delete_one({"token_hash": token_hash})
    return {"status": "shared", "space_id": invitation["space_id"]}


@api_router.post("/spaces")
async def create_space(body: SpaceInput, user: dict = Depends(get_current_user)):
    name = body.name.strip()
    if not name:
        raise HTTPException(status_code=400, detail="Space name cannot be empty")
    if body.template not in ("task_management", "shopping_list", "project_management"):
        raise HTTPException(status_code=400, detail="Invalid Space template")
    weekdays = sorted({day for day in body.carry_weekdays if 0 <= day <= 6})
    if not weekdays:
        raise HTTPException(status_code=400, detail="Select at least one carry-over day")
    uid = user["user_id"]
    space = {
        "space_id": f"space_{uuid.uuid4().hex[:16]}",
        "name": name,
        "owner_id": uid,
        "is_default": False,
        "template": body.template,
        "created_at": datetime.now(timezone.utc).isoformat(),
    }
    await db.spaces.insert_one(space)
    await db.space_members.insert_one(
        {
            "space_id": space["space_id"],
            "user_id": uid,
            "role": "owner",
            "joined_at": datetime.now(timezone.utc).isoformat(),
        }
    )
    initial_settings = {
        "rollover_enabled": True,
        "carry_weekdays": weekdays,
        "carry_completed": body.carry_completed,
        "interval_mode": "daily",
        "interval_days": 1,
        "user_id": uid,
    }
    await db.settings.update_one(
        {"space_id": space["space_id"]},
        {"$set": initial_settings},
        upsert=True,
    )
    return {
        "space_id": space["space_id"],
        "name": space["name"],
        "owner_id": uid,
        "is_default": False,
        "template": space["template"],
        "role": "owner",
    }


@api_router.get("/board")
async def get_board(
    date: str,
    space_id: Optional[str] = None,
    include_all_days: bool = True,
    before: Optional[str] = None,
    user: dict = Depends(get_current_user),
):
    if not valid_date(date):
        raise HTTPException(
            status_code=400,
            detail="Invalid date",
        )
    if before is not None and not valid_date(before):
        raise HTTPException(
            status_code=400,
            detail="Invalid before date",
        )

    space = await get_accessible_space(user["user_id"], space_id)
    sid = space["space_id"]
    owner_id = space["owner_id"]

    # Load effective settings.
    settings_doc = await db.settings.find_one(
        {"space_id": sid},
        {"_id": 0},
    )

    settings = effective_settings(settings_doc)

    # Let the rollover decision/execution logic handle rollover.
    #
    # This checks:
    #   - rollover_enabled
    #   - allowed weekday
    #   - interval
    #   - last_rollover_date
    #
    # and, if appropriate, calls roll_over().
    await maybe_roll_over(
        space_id=sid,
        owner_id=owner_id,
        today=date,
        settings=settings,
    )

    # Reload settings because maybe_roll_over() may have updated
    # last_rollover_date.
    settings_doc = await db.settings.find_one(
        {"space_id": sid},
        {"_id": 0},
    )

    settings = effective_settings(settings_doc)

    # Always create the current day document on open.
    today_doc = await db.days.find_one(
        {"space_id": sid, "date": date},
        {"_id": 1},
    )
    if not today_doc:
        await _upsert_day(sid, date, "", owner_id)

    has_more_days = False
    if include_all_days and before is None:
        days = (
            await db.days.find(
                {"space_id": sid},
                {"_id": 0},
            )
            .sort("date", -1)
            .to_list(1000)
        )
    elif before is None:
        days = (
            await db.days.find(
                {"space_id": sid, "date": {"$gte": date}},
                {"_id": 0},
            )
            .sort("date", -1)
            .to_list(1000)
        )
        has_more_days = await db.days.find_one(
            {"space_id": sid, "date": {"$lt": date}},
            {"_id": 1},
        ) is not None
    else:
        page_size = 5
        page = (
            await db.days.find(
                {"space_id": sid, "date": {"$lt": before}},
                {"_id": 0},
            )
            .sort("date", -1)
            .to_list(page_size + 1)
        )
        has_more_days = len(page) > page_size
        days = page[:page_size]

    backlog = await db.backlog.find_one(
        {"space_id": sid},
        {"_id": 0},
    ) or {"items": []}

    return {
        "today": date,
        "days": [
            {
                "date": d["date"],
                "content": d.get("content", ""),
            }
            for d in days
        ],
        "has_more_days": has_more_days,
        "backlog": {
            "items": backlog.get("items", []),
        },
        "settings": {key: settings[key] for key in DEFAULT_SETTINGS},
    }


async def _upsert_day(space_id: str, date: str, content: str, owner_id: str):
    filt = {"space_id": space_id, "date": date}
    update = {
        "$set": {
            "content": content,
            "user_id": owner_id,
            "updated_at": datetime.now(timezone.utc).isoformat(),
        }
    }
    try:
        await db.days.update_one(filt, update, upsert=True)
    except DuplicateKeyError:
        # A concurrent upsert on the Space/date index is safe to retry as an update.
        await db.days.update_one(filt, update)


@api_router.put("/days/{date}")
async def save_day(
    date: str,
    body: DayInput,
    space_id: Optional[str] = None,
    user: dict = Depends(get_current_user),
):
    if not valid_date(date):
        raise HTTPException(status_code=400, detail="Invalid date")
    space = await get_accessible_space(user["user_id"], space_id)
    require_space_write_access(space)
    await _upsert_day(space["space_id"], date, body.content, space["owner_id"])
    return {"ok": True}


@api_router.delete("/days/{date}")
async def delete_day(
    date: str,
    space_id: Optional[str] = None,
    user: dict = Depends(get_current_user),
):
    if not valid_date(date):
        raise HTTPException(status_code=400, detail="Invalid date")
    space = await get_accessible_space(user["user_id"], space_id)
    require_space_write_access(space)
    await db.days.delete_one({"space_id": space["space_id"], "date": date})
    return {"ok": True}


@api_router.put("/backlog")
async def save_backlog(
    body: BacklogInput,
    space_id: Optional[str] = None,
    user: dict = Depends(get_current_user),
):
    space = await get_accessible_space(user["user_id"], space_id)
    require_space_write_access(space)
    items = [i.model_dump() for i in body.items]
    await db.backlog.update_one(
        {"space_id": space["space_id"]},
        {
            "$set": {
                "items": items,
                "user_id": space["owner_id"],
                "updated_at": datetime.now(timezone.utc).isoformat(),
            }
        },
        upsert=True,
    )
    return {"items": items}


@api_router.put("/settings")
async def save_settings(
    body: SettingsInput,
    space_id: Optional[str] = None,
    user: dict = Depends(get_current_user),
):
    space = await get_accessible_space(user["user_id"], space_id)
    require_space_write_access(space)
    if body.interval_mode not in ("daily", "weekly", "custom"):
        raise HTTPException(status_code=400, detail="Invalid interval mode")
    weekdays = sorted({d for d in body.carry_weekdays if 0 <= d <= 6})
    update = {
        "rollover_enabled": body.rollover_enabled,
        "carry_weekdays": weekdays or [0, 1, 2, 3, 4, 5, 6],
        "carry_completed": body.carry_completed,
        "interval_mode": body.interval_mode,
        "interval_days": max(1, body.interval_days),
    }
    await db.settings.update_one(
        {"space_id": space["space_id"]},
        {"$set": {**update, "user_id": space["owner_id"]}},
        upsert=True,
    )
    return update


@api_router.get("/")
async def root():
    return {"message": "Plain Todo API"}


app.include_router(api_router)


@app.on_event("startup")
async def startup():
    await db.users.create_index("email", unique=True)
    await db.users.create_index("user_id")
    await db.user_sessions.create_index("session_token")
    await db.spaces.create_index("space_id", unique=True)
    await db.spaces.create_index(
        [("owner_id", 1)],
        unique=True,
        partialFilterExpression={"is_default": True},
    )
    await db.space_members.create_index(
        [("space_id", 1), ("user_id", 1)], unique=True
    )
    await db.space_members.create_index("user_id")
    await db.space_invitations.create_index("token_hash", unique=True)
    await db.space_invitations.create_index(
        [("space_id", 1), ("email", 1)], unique=True
    )
    day_indexes = await db.days.index_information()
    if "user_id_1_date_1" in day_indexes:
        await db.days.drop_index("user_id_1_date_1")

    admin_email = os.environ.get("ADMIN_EMAIL")
    admin_password = os.environ.get("ADMIN_PASSWORD")
    if admin_email and admin_password:
        existing = await db.users.find_one({"email": admin_email})
        if existing is None:
            await db.users.insert_one(
                {
                    "user_id": f"user_{uuid.uuid4().hex[:12]}",
                    "email": admin_email,
                    "name": "Admin",
                    "password_hash": hash_password(admin_password),
                    "picture": None,
                    "role": "admin",
                    "created_at": datetime.now(timezone.utc).isoformat(),
                }
            )
        elif not verify_password(admin_password, existing.get("password_hash", "")):
            await db.users.update_one(
                {"email": admin_email},
                {"$set": {"password_hash": hash_password(admin_password)}},
            )

    users = await db.users.find({}, {"_id": 0, "user_id": 1}).to_list(None)
    for existing_user in users:
        await ensure_personal_space(existing_user["user_id"])

    await db.days.create_index([("space_id", 1), ("date", 1)], unique=True)
    await db.backlog.create_index("space_id", unique=True)
    await db.settings.create_index("space_id", unique=True)


@app.on_event("shutdown")
async def shutdown_db_client():
    client.close()
