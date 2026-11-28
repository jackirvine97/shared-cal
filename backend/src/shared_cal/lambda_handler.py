"""AWS Lambda entry point: browser → function URL → this handler → the FastAPI app.

The app answers both the API (/api/*) and the web app (everything else, from the bundled build).
Settings come from the function's environment (SHARED_CAL_*), set by infra/app.
"""

from mangum import Mangum

from shared_cal.main import create_app

handler = Mangum(create_app(), lifespan="off")
