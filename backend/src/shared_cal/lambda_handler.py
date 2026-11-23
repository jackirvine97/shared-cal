"""AWS Lambda entry point: CloudFront → function URL → this handler → the FastAPI app.

Settings come from the function's environment (SHARED_CAL_*), set by infra/app.
"""

from mangum import Mangum

from shared_cal.main import create_app

handler = Mangum(create_app(), lifespan="off")
