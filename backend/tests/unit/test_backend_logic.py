import asyncio
from datetime import datetime, timedelta, timezone

import jwt

import server


def test_roll_over_includes_latest_saved_day_across_empty_date_gaps(monkeypatch):
    class Cursor:
        def __init__(self, documents):
            self.documents = documents

        def sort(self, field, direction):
            self.documents.sort(
                key=lambda document: document[field],
                reverse=direction < 0,
            )
            return self

        async def to_list(self, length):
            return self.documents[:length]

    class Days:
        def __init__(self):
            self.documents = [
                {"date": "2026-12-20", "content": "[ ] Last used task"},
            ]

        async def find_one(self, query, projection, sort=None):
            date_filter = query["date"]
            if "$lt" not in date_filter:
                return next(
                    (
                        document
                        for document in self.documents
                        if document["date"] == date_filter
                    ),
                    None,
                )
            cutoff = date_filter["$lt"]
            return max(
                (document for document in self.documents if document["date"] < cutoff),
                key=lambda document: document["date"],
                default=None,
            )

        def find(self, query, projection):
            date_range = query["date"]
            return Cursor([
                document
                for document in self.documents
                if date_range["$gte"] <= document["date"] < date_range["$lt"]
            ])

    class Database:
        days = Days()

    saved = {}

    async def save_day(space_id, date, content, owner_id):
        saved.update(date=date, content=content)

    monkeypatch.setattr(server, "db", Database())
    monkeypatch.setattr(server, "_upsert_day", save_day)

    result = asyncio.run(server.roll_over("space", "owner", "2026-12-30", 1))

    assert result == {"rolled_over": True, "days": 10, "tasks_added": 1}
    assert saved == {"date": "2026-12-30", "content": "[ ] Last used task"}


def test_roll_over_can_include_completed_tasks(monkeypatch):
    class Cursor:
        def __init__(self, documents):
            self.documents = documents

        def sort(self, field, direction):
            self.documents.sort(key=lambda document: document[field], reverse=direction < 0)
            return self

        async def to_list(self, length):
            return self.documents[:length]

    class Days:
        async def find_one(self, query, projection, sort=None):
            date_filter = query["date"]
            return {"date": "2026-12-29"} if "$lt" in date_filter else None

        def find(self, query, projection):
            return Cursor([{
                "date": "2026-12-29",
                "content": "[ ] Open item\n[x] Completed item",
            }])

    class Database:
        days = Days()

    saved = {}

    async def save_day(space_id, date, content, owner_id):
        saved["content"] = content

    monkeypatch.setattr(server, "db", Database())
    monkeypatch.setattr(server, "_upsert_day", save_day)

    result = asyncio.run(server.roll_over(
        "space", "owner", "2026-12-30", 1, carry_completed=True
    ))

    assert result == {"rolled_over": True, "days": 1, "tasks_added": 2}
    assert saved["content"] == "[ ] Open item\n[x] Completed item"


def test_extract_open_task_blocks_keeps_subtasks_and_notes():
    content = (
        "# Work\n"
        "[ ] Parent\n"
        "  [ ] Child\n"
        "  - note\n"
        "[x] Completed\n"
        "[ ] Next\n"
        "# Home\n"
        "[ ] Another"
    )

    assert server.extract_open_task_blocks(content) == [
        ["[ ] Parent", "  [ ] Child", "  - note"],
        ["[ ] Next"],
        ["[ ] Another"],
    ]


def test_extract_open_task_blocks_can_include_completed_tasks():
    content = "[x] Bought apples\n  - keep this item\n[ ] Buy milk"

    assert server.extract_open_task_blocks(content, include_completed=True) == [
        ["[x] Bought apples", "  - keep this item"],
        ["[ ] Buy milk"],
    ]


def test_collect_open_tasks_by_section_preserves_order_and_groups_unsectioned_tasks():
    documents = [
        {
            "content": (
                "[ ] First\n"
                "# Work\n"
                "[ ] Review\n"
                "  - notes\n"
                "# Home\n"
                "[ ] Dishes"
            )
        },
        {"content": "# Work\n[ ] Deploy"},
    ]

    assert server._collect_open_tasks_by_section(documents) == [
        {"section": None, "blocks": [["[ ] First"]]},
        {"section": "# Work", "blocks": [["[ ] Review", "  - notes"], ["[ ] Deploy"]]},
        {"section": "# Home", "blocks": [["[ ] Dishes"]]},
    ]


def test_build_rollover_content_omits_empty_groups_and_preserves_sections():
    groups = [
        {"section": "# Empty", "blocks": []},
        {"section": "# Work", "blocks": [["[ ] Review"], ["[ ] Deploy"]]},
        {"section": "", "blocks": [["[ ] Unsorted"]]},
    ]

    assert server._build_rollover_content(groups) == (
        "# Work\n[ ] Review\n[ ] Deploy\n[ ] Unsorted"
    )


def test_merge_rollover_content_adds_tasks_to_existing_matching_section():
    planned_content = "# Work\n[ ] Planned task\n\n# Home\n[ ] Already planned"
    section_groups = [
        {"section": "# work", "blocks": [["[ ] Carried task"]]},
        {"section": "# Other", "blocks": [["[ ] New section task"]]},
        {"section": None, "blocks": [["[ ] Unsectioned task"]]},
    ]

    assert server._merge_rollover_content(planned_content, section_groups) == (
        "# Work\n"
        "[ ] Planned task\n"
        "[ ] Carried task\n"
        "\n"
        "# Home\n"
        "[ ] Already planned\n"
        "\n"
        "# Other\n"
        "[ ] New section task\n"
        "\n"
        "[ ] Unsectioned task"
    )


def test_get_rollover_days_returns_none_when_disabled_or_already_run():
    assert server.get_rollover_days(
        {"rollover_enabled": False}, "2026-12-29"
    ) is None
    assert server.get_rollover_days(
        {"last_rollover_date": "2026-12-29"}, "2026-12-29"
    ) is None


def test_get_rollover_days_respects_weekdays_and_weekly_interval():
    settings = {
        "carry_weekdays": [0, 1, 2, 3, 4],
        "interval_mode": "weekly",
        "last_rollover_date": "2026-12-21",
    }

    assert server.get_rollover_days(settings, "2026-12-27") is None
    assert server.get_rollover_days(settings, "2026-12-28") == 7


def test_get_rollover_days_uses_custom_interval_and_falls_back_for_bad_date():
    settings = {"interval_mode": "custom", "interval_days": 3}

    assert server.get_rollover_days(settings, "2026-12-29") == 3
    assert server.get_rollover_days(
        {**settings, "last_rollover_date": "not-a-date"}, "2026-12-29"
    ) == 3
    assert server.get_rollover_days(
        {**settings, "last_rollover_date": "2026-12-27"}, "2026-12-29"
    ) is None


def test_valid_date_accepts_real_calendar_dates_only():
    assert server.valid_date("2024-02-29")
    assert not server.valid_date("2025-02-29")
    assert not server.valid_date("2026-13-01")
    assert not server.valid_date("20260101")


def test_effective_settings_applies_defaults_and_legacy_workday_setting():
    assert server.effective_settings({"rollover_mode": "workdays"}) == {
        "rollover_enabled": True,
        "carry_weekdays": [0, 1, 2, 3, 4],
        "carry_completed": False,
        "interval_mode": "daily",
        "interval_days": 1,
        "last_rollover_date": None,
    }


def test_effective_settings_prefers_current_values_without_mutating_defaults():
    stored = {
        "rollover_enabled": False,
        "carry_weekdays": [1, 3],
        "carry_completed": True,
        "interval_mode": "custom",
        "interval_days": 4,
        "last_rollover_date": "2026-12-28",
    }

    assert server.effective_settings(stored) == stored
    assert server.DEFAULT_SETTINGS == {
        "rollover_enabled": True,
        "carry_weekdays": [0, 1, 2, 3, 4, 5, 6],
        "carry_completed": False,
        "interval_mode": "daily",
        "interval_days": 1,
    }


def test_space_access_permissions_for_manager_and_owner():
    server.require_space_write_access({"role": "manager"})
    server.require_space_management_access({"role": "manager"})
    server.require_space_owner({"role": "owner"})

    import pytest

    with pytest.raises(server.HTTPException):
        server.require_space_management_access({"role": "editor"})
    with pytest.raises(server.HTTPException):
        server.require_space_owner({"role": "manager"})


def test_public_user_excludes_internal_fields():
    user = {
        "user_id": "user_123",
        "email": "user@example.com",
        "name": "User",
        "picture": None,
        "password_hash": "secret-hash",
        "google_id": "google-user-id",
    }

    assert server.public_user(user) == {
        "user_id": "user_123",
        "email": "user@example.com",
        "name": "User",
        "picture": None,
    }


def test_password_hash_verifies_password_and_rejects_mismatch():
    password_hash = server.hash_password("correct horse battery staple")

    assert server.verify_password("correct horse battery staple", password_hash)
    assert not server.verify_password("wrong password", password_hash)
    assert not server.verify_password("anything", "not-a-bcrypt-hash")


def test_access_token_has_expected_subject_email_type_and_expiration():
    issued_at = datetime.now(timezone.utc)
    token = server.create_access_token("user_123", "user@example.com")
    payload = jwt.decode(token, server.get_jwt_secret(), algorithms=["HS256"])

    assert payload["sub"] == "user_123"
    assert payload["email"] == "user@example.com"
    assert payload["type"] == "access"
    expires_at = datetime.fromtimestamp(payload["exp"], timezone.utc)
    assert expires_at > issued_at
    assert expires_at <= issued_at + timedelta(seconds=server.JWT_ACCESS_TOKEN_TTL_SECONDS)
