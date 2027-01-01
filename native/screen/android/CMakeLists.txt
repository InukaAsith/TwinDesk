# TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
# TdStream in the Android app: the viewer (view.cpp) and its own screen (share.cpp). build-rust.sh first; android/app/build.gradle.kts runs this.
cmake_minimum_required(VERSION 3.22)
project(tdview C CXX)
set(CMAKE_CXX_STANDARD 17)
set(CMAKE_POSITION_INDEPENDENT_CODE ON)
set(RUST_arm64-v8a aarch64-linux-android)
set(RUST_armeabi-v7a armv7-linux-androideabi)
set(RUST_x86_64 x86_64-linux-android)
set(TDS ${CMAKE_CURRENT_SOURCE_DIR}/../../tdstream)
set(OPUS_BUILD_SHARED_LIBRARY OFF CACHE BOOL "" FORCE)
add_subdirectory(out/opus opus EXCLUDE_FROM_ALL) # build-rust.sh got it
add_library(tdview SHARED view.cpp share.cpp lane.cpp sound.cpp ../sound.cpp ../screensound.cpp)
target_include_directories(tdview PRIVATE ${TDS}/include)
target_compile_options(tdview PRIVATE -O2 -Wall -Wextra -Werror -fvisibility=hidden)
target_link_options(tdview PRIVATE -Wl,--gc-sections -Wl,--exclude-libs,ALL -Wl,-z,max-page-size=16384)
target_link_libraries(tdview PRIVATE ${TDS}/target/${RUST_${ANDROID_ABI}}/release/libtdstream.a opus aaudio mediandk android log)
