set -e
D=/tmp/pgfesta; B=/usr/lib/postgresql/16/bin
id pgt >/dev/null 2>&1 || useradd -m pgt
if [ ! -d $D ]; then mkdir $D; chown pgt $D; su pgt -c "$B/initdb -D $D -A trust >/dev/null"; fi
su pgt -c "$B/pg_ctl -D $D status" >/dev/null || su pgt -c "$B/pg_ctl -D $D -o '-p 5544 -k /tmp' -l /tmp/pg.log start" >/dev/null
sleep 1
P="psql -h /tmp -p 5544 -U pgt -v ON_ERROR_STOP=1 -q"
$P postgres -c "drop database if exists festa" ; $P postgres -c "create database festa"
$P postgres -c "do \$\$ begin create role anon login; exception when duplicate_object then null; end \$\$; do \$\$ begin create role authenticated; exception when duplicate_object then null; end \$\$;"
$P festa -f "$(dirname $0)/../server/festa.sql"
echo db ok
