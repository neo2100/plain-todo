from datetime import datetime, timezone

import jwt

import server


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
        "interval_mode": "daily",
        "interval_days": 1,
        "last_rollover_date": None,
    }


def test_effective_settings_prefers_current_values_without_mutating_defaults():
    stored = {
        "rollover_enabled": False,
        "carry_weekdays": [1, 3],
        "interval_mode": "custom",
        "interval_days": 4,
        "last_rollover_date": "2026-12-28",
    }

    assert server.effective_settings(stored) == stored
    assert server.DEFAULT_SETTINGS == {
        "rollover_enabled": True,
        "carry_weekdays": [0, 1, 2, 3, 4, 5, 6],
        "interval_mode": "daily",
        "interval_days": 1,
    }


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
    token = server.create_access_token("user_123", "user@example.com")
    payload = jwt.decode(token, server.get_jwt_secret(), algorithms=["HS256"])

    assert payload["sub"] == "user_123"
    assert payload["email"] == "user@example.com"
    assert payload["type"] == "access"
    assert datetime.fromtimestamp(payload["exp"], timezone.utc) > datetime.now(
        timezone.utc
    )
