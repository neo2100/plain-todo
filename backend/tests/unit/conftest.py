import os


os.environ.update(
    {
        "MONGO_URL": "mongodb://127.0.0.1:27017",
        "DB_NAME": "plain_todo_unit_tests",
        "JWT_SECRET": "unit-test-jwt-secret-with-at-least-32-bytes",
        "SESSION_SECRET": "unit-test-session-secret-with-at-least-32-bytes",
        "GOOGLE_CLIENT_ID": "unit-test-client-id",
        "GOOGLE_CLIENT_SECRET": "unit-test-client-secret",
    }
)
