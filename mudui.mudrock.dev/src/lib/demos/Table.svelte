<script lang="ts">
  import { Table, type TableColumn } from "mudui";

  interface Process {
    name: string;
    pid: number;
    cpu: number;
    memory: string;
  }

  const processes: Process[] = [
    { name: "postgres", pid: 812, cpu: 12.4, memory: "512 MB" },
    { name: "node", pid: 1440, cpu: 48.9, memory: "1.2 GB" },
    { name: "nginx", pid: 233, cpu: 0.7, memory: "38 MB" },
    { name: "redis-server", pid: 977, cpu: 3.1, memory: "96 MB" },
    { name: "bun", pid: 2051, cpu: 21.5, memory: "240 MB" },
  ];

  const columns: TableColumn<Process>[] = [
    { key: "name", title: "Name", grow: true },
    { key: "pid", title: "PID", align: "right" },
    {
      key: "cpu",
      title: "CPU",
      align: "right",
      format: (process) => `${process.cpu.toFixed(1)}%`,
      color: (process) => (process.cpu > 40 ? "red" : undefined),
    },
    { key: "memory", title: "Memory", align: "right" },
  ];

  let picked = $state("nothing yet");
</script>

<box padding="1 2" gap={1}>
  <Table
    {columns}
    rows={processes}
    autofocus
    onselect={(_, process) => (picked = process.name)}
  />
  <txt>Opened: {picked}</txt>
  <txt dim>Up and Down move, Enter or a click opens a row</txt>
</box>
