#!/usr/bin/env bash
# Runs the test suite inside Docker. Nothing is installed on this machine.
#   ./tests/run.sh                 run everything, in parallel containers
#   ./tests/run.sh Sharing         run one group (or Group.test_name)
#   SPLIT=1 ./tests/run.sh Cards Search   the same, in one container each
#   UBUNTU=25.10 ./tests/run.sh    test on GNOME 49 instead of 46 (26.04: 50, 26.10: 51)
set -euo pipefail
repo=$(cd "$(dirname "$0")/.." && pwd)
ubuntu=${UBUNTU:-24.04}
image=clipboard-cards-test:$ubuntu
output=$repo/tests/output/$ubuntu
prefix=clipboard-cards-test-$$

docker build -q --build-arg UBUNTU="$ubuntu" -t "$image" "$repo/tests" >/dev/null

# Each part gets its own container and its own GNOME Shell.
if [ $# -gt 0 ]; then
    [ -n "${SPLIT:-}" ] && parts=("$@") || parts=("$*")
else
    # Spread the groups by number of tests, largest first, over four parts
    mapfile -t parts < <(awk '
        /^class .*\((Base|StorageHelpers|unittest.TestCase)\):/ && !/^class Base/ { sub(/^class /, ""); sub(/\(.*/, ""); group = $0 }
        /^    def test_/ { count[group]++ }
        END { for (g in count) print count[g], g }' "$repo/tests/test_extension.py" | sort -rn | awk '
        { least = 1; for (i = 2; i <= 4; i++) if (load[i] < load[least]) least = i
          load[least] += $1; part[least] = part[least] $2 " " }
        END { for (i = 1; i <= 4; i++) print part[i] }')
fi

cleanup() { for i in "${!parts[@]}"; do docker rm -f "$prefix-$i" >/dev/null 2>&1 || true; done; }
trap cleanup EXIT
rm -rf "$output"
mkdir -p "$output"

run_part() {
    local status=0
    # The source is mounted read-only; no ports are published.
    # shellcheck disable=SC2086
    docker run --init --name "$prefix-$1" -v "$repo":/src:ro "$image" \
        timeout 300 bash /src/tests/session.sh $2 > "$output/results-$1.txt" 2>&1 || status=$?
    docker cp -q "$prefix-$1":/home/tester/output "$output/part-$1" 2>/dev/null || true
    return $status
}

pids=()
for i in "${!parts[@]}"; do
    [ "$i" = 0 ] || sleep 1.5  # starting several GNOME Shells at once makes them stall
    run_part "$i" "${parts[i]}" & pids+=($!)
done
status=0
for pid in "${pids[@]}"; do wait "$pid" || status=1; done

cat "$output"/results-*.txt
echo
echo "Logs and screenshots: $output"
[ $status = 0 ] && echo 'ALL PASSED' || echo 'SOME TESTS FAILED'
exit $status
