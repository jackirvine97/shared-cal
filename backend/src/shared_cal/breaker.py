"""Circuit breaker: switches the API off when its traffic looks like a flood.

AWS has no spending cap, so infra/app sets a CloudWatch alarm on the API's request count. If it sees
far more requests than two people ever make, it runs this, which sets the API's reserved concurrency
to 0: Lambda then turns every request away without running, or billing, the API.

Switch it back on by deploying, or with
`aws lambda delete-function-concurrency --function-name shared-cal-<env>-api`.
"""

import logging
import os

import boto3

log = logging.getLogger()
log.setLevel(logging.INFO)


def handler(event: dict, context: object) -> dict:
    name = os.environ["TARGET_FUNCTION"]
    boto3.client("lambda").put_function_concurrency(
        FunctionName=name, ReservedConcurrentExecutions=0
    )
    reason = event.get("alarmData", {}).get("state", {}).get("reason", "invoked by hand")
    log.warning("Switched %s off: %s", name, reason)
    return {"switched_off": name}
