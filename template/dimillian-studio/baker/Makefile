CXX ?= clang++
CXXFLAGS ?= -O3 -std=c++17 -pthread -Wall -Wextra

all: path_tracer

path_tracer: path_tracer.cpp
	$(CXX) $(CXXFLAGS) path_tracer.cpp -o path_tracer

test: path_tracer
	./path_tracer --width 64 --height 48 --spp 64 --bounces 4 --out-dir ./baked_test

clean:
	rm -f path_tracer
