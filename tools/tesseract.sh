#!/bin/bash
# Builds parts/windows/tesseract.exe on Linux. Needs cmake and g++-mingw-w64-x86-64-posix.
set -e
mkdir -p /tmp/tess/fix && cd /tmp/tess
[ -d lept ] || git clone -q --depth 1 -b 1.87.0 https://github.com/DanBloomberg/leptonica lept
[ -d tess ] || git clone -q --depth 1 -b 5.5.2 https://github.com/tesseract-ocr/tesseract tess
ln -sf "$(x86_64-w64-mingw32-gcc -print-file-name=libws2_32.a)" fix/libWs2_32.a
cat > tc.cmake <<'E'
set(CMAKE_SYSTEM_NAME Windows)
set(CMAKE_SYSTEM_PROCESSOR AMD64)
set(CMAKE_C_COMPILER x86_64-w64-mingw32-gcc-posix)
set(CMAKE_CXX_COMPILER x86_64-w64-mingw32-g++-posix)
set(CMAKE_RC_COMPILER x86_64-w64-mingw32-windres)
set(CMAKE_FIND_ROOT_PATH /tmp/tess/out)
set(CMAKE_FIND_ROOT_PATH_MODE_PROGRAM NEVER)
set(CMAKE_FIND_ROOT_PATH_MODE_LIBRARY ONLY)
set(CMAKE_FIND_ROOT_PATH_MODE_INCLUDE ONLY)
set(CMAKE_FIND_ROOT_PATH_MODE_PACKAGE ONLY)
E
C="-DCMAKE_TOOLCHAIN_FILE=/tmp/tess/tc.cmake -DCMAKE_BUILD_TYPE=Release -DBUILD_SHARED_LIBS=OFF -DCMAKE_INSTALL_PREFIX=/tmp/tess/out -DCMAKE_POLICY_VERSION_MINIMUM=3.5"
cmake -S lept -B bl $C -DSW_BUILD=OFF -DENABLE_ZLIB=OFF -DENABLE_PNG=OFF -DENABLE_GIF=OFF -DENABLE_JPEG=OFF -DENABLE_TIFF=OFF -DENABLE_WEBP=OFF -DENABLE_OPENJPEG=OFF
cmake --build bl -j4 --target install
cmake -S tess -B bt $C -DSW_BUILD=OFF -DBUILD_TRAINING_TOOLS=OFF -DDISABLE_CURL=ON -DDISABLE_ARCHIVE=ON -DDISABLE_TIFF=ON -DGRAPHICS_DISABLED=ON -DOPENMP_BUILD=OFF -DLEPT_TIFF_RESULT=1 -DLEPT_TIFF_RESULT__TRYRUN_OUTPUT= -DENABLE_NATIVE=OFF -DLeptonica_DIR=/tmp/tess/out/lib/cmake/leptonica -DCMAKE_EXE_LINKER_FLAGS="-static -s -L/tmp/tess/fix"
cmake --build bt -j4 --target install
cp out/bin/tesseract.exe "$OLDPWD/parts/windows/"
