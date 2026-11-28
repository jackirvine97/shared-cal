from mangum import Mangum

from shared_cal.main import create_app

handler = Mangum(create_app(), lifespan="off")
