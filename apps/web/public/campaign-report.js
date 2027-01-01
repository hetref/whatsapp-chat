(() => {
  const token = location.hash.slice(1);
  const label = document.querySelector("#update");
  const article = document.querySelector("article");
  const groups = {
    summary: { delivered: "Delivered", interested: "Interested", submitted: "Forms submitted" },
    delivery: {
      phones: "Total phones",
      skipped: "Excluded",
      queued: "In queue",
      awaiting: "Awaiting receipt",
      sent: "Sent",
      read: "Read",
      failed: "Failed",
    },
    responses: { replies: "Any reply", declined: "Not Now / decline" },
    flows: {
      flowsQueued: "In queue",
      flowsAwaiting: "Awaiting receipt",
      flowsSent: "Sent",
      flowsDelivered: "Delivered",
      flowsRead: "Read",
      flowsStopped: "Failed or stopped",
    },
  };
  function unavailable() {
    article.hidden = true;
    article.replaceChildren();
    label.textContent = "This link is invalid, expired or revoked.";
  }
  async function refresh() {
    if (!/^[a-f0-9]{64}$/.test(token)) return unavailable();
    try {
      const response = await fetch("/api/campaigns/client-report", {
        method: "POST",
        cache: "no-store",
        credentials: "omit",
        redirect: "error",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token }),
        signal: AbortSignal.timeout(10000),
      });
      if (response.status === 404) return unavailable();
      if (!response.ok) throw Error();
      const result = await response.json();
      for (const [id, fields] of Object.entries(groups)) {
        const tiles = Object.entries(fields).map(([key, title]) => {
          const tile = document.createElement("div");
          const dt = document.createElement("dt"),
            dd = document.createElement("dd");
          dt.textContent = title;
          dd.textContent = result[key].toLocaleString();
          tile.append(dt, dd);
          return tile;
        });
        document.getElementById(id).replaceChildren(...tiles);
      }
      document.querySelector("#stage").textContent = "Wave " + result.wave + " · " + result.status.toLowerCase();
      label.textContent = "Updated " + new Date(result.updated).toLocaleString() + " · Refreshes every 15 seconds";
      article.hidden = false;
    } catch {
      article.hidden = true;
      label.textContent = "Live counts unavailable. Retrying in 15 seconds.";
    }
    setTimeout(refresh, 15000);
  }
  refresh();
})();
