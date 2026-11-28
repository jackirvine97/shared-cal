"""The circuit breaker that a CloudWatch alarm runs when the API is flooded."""

import boto3
import pytest
from botocore.stub import Stubber

from shared_cal import breaker


def test_breaker_switches_the_api_off(aws: None, monkeypatch: pytest.MonkeyPatch) -> None:
    client = boto3.client("lambda", region_name="eu-west-2")
    monkeypatch.setattr(breaker.boto3, "client", lambda service: client)
    monkeypatch.setenv("TARGET_FUNCTION", "shared-cal-dev-api")

    # The shape CloudWatch sends when an alarm invokes a Lambda directly (trimmed).
    event = {"alarmData": {"alarmName": "shared-cal-dev-api-flood", "state": {"reason": "Over"}}}
    with Stubber(client) as stub:
        stub.add_response(
            "put_function_concurrency",
            {"ReservedConcurrentExecutions": 0},
            {"FunctionName": "shared-cal-dev-api", "ReservedConcurrentExecutions": 0},
        )
        assert breaker.handler(event, None) == {"switched_off": "shared-cal-dev-api"}
        stub.assert_no_pending_responses()
