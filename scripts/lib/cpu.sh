#!/usr/bin/env bash
#
# Shared helper: a sensible default for the number of parallel games.
#
# One game needs about one fast core (only one engine thinks at a time), and fastchess, the
# editor and the system need some room too. The default is (fast cores - 2) on machines with
# more than 4 fast cores, (fast cores - 1) up to 4, and 1 otherwise. On Apple silicon only the
# performance cores count: efficiency cores are slower and make timing unreliable.

default_concurrency() {
  local cpus=""
  if [ "$(uname)" = "Darwin" ]; then
    cpus=$(sysctl -n hw.perflevel0.logicalcpu 2>/dev/null || true)
  fi
  if [ -z "$cpus" ]; then
    cpus=$(getconf _NPROCESSORS_ONLN 2>/dev/null || echo 2)
  fi
  if [ "$cpus" -gt 4 ]; then
    echo $((cpus - 2))
  elif [ "$cpus" -gt 2 ]; then
    echo $((cpus - 1))
  else
    echo 1
  fi
}