import os
import tempfile
from pathlib import Path

# Never touch the user's actual library during tests.
os.environ['DATA_DIR'] = tempfile.mkdtemp(prefix='lpe-tests-')
