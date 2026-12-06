<script lang="ts">
  import { LogView } from "mudui";

  interface Line {
    text: string;
    color?: string;
    dim?: boolean;
    bold?: boolean;
  }

  const requests: Line[] = [
    { text: "GET /api/users 200 12ms" },
    { text: "GET /api/orders 200 31ms" },
    { text: "POST /api/login 401 8ms", color: "yellow" },
    { text: "GET /health 200 1ms", dim: true },
    { text: "POST /api/orders 500 220ms", color: "red" },
    { text: "GET /api/products 200 18ms" },
  ];

  /** Puts the current time in front of a line */
  function stamp(line: Line): Line {
    const time = new Date().toLocaleTimeString("en-GB");
    return { ...line, text: `${time}  ${line.text}` };
  }

  let lines = $state([
    stamp({ text: "Listening on port 3000", bold: true }),
    ...requests.map(stamp),
  ]);

  $effect(() => {
    const timer = setInterval(() => {
      lines.push(stamp(requests[lines.length % requests.length]));
    }, 800);
    return () => clearInterval(timer);
  });
</script>

<box padding="1 2" gap={1}>
  <box border="round" title="server.log" paddingX={1}>
    <LogView {lines} height={8} />
  </box>
  <txt dim>Tab focuses the log, then arrows, Home and End scroll it</txt>
</box>
