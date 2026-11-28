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
