#!/bin/bash
set -eu
cd "$(dirname "$0")/.."
mkdir -p out shots
export MACOSX_DEPLOYMENT_TARGET=13.0
clang++ -std=c++17 -fobjc-arc -O1 -g -Wall -Wextra -Werror -Wno-unused-parameter -Wno-missing-field-initializers \
  -fsanitize=address,undefined -fno-sanitize-recover=all -I../tdstream/include test/view-mac.mm mac/fonts.mm overlay.cpp ../engine/screenlook.cpp \
  -framework Cocoa -framework CoreText -framework QuartzCore -framework Metal -framework CoreMedia -framework CoreVideo -framework VideoToolbox -o out/view-test
perl -e 'alarm 60; exec @ARGV' out/view-test
clang++ -std=c++17 -Wall -Wextra -Werror -fsanitize=address,undefined -I../tdstream/include test/geometry-mac.cpp -o out/geometry
node test/geometry-mac.js out/geometry
clang++ -std=c++17 -Wall -Wextra -Werror -fsanitize=address,undefined test/times-mac.cpp -o out/times
node test/times-mac.js out/times
