#!/bin/sh
set -eu
bundle=$(CDPATH= cd -P "$(dirname "$0")" && pwd)
exec /bin/sh "$bundle/install.sh"
