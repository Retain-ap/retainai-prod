import React from "react";

export function unavailable(feed) {
  return Boolean(feed && (feed.loading || feed.error) && !feed.updated && !feed.cached);
}

function Notice({ feed, name }) {
  if (!feed?.loading && !feed?.error) return null;
  if (feed.loading) return <p role="status">Loading {name}…</p>;
  return (
    <div role="alert" className="product-card">
      Could not refresh {name}.{" "}
      {feed.updated ? <span>Last updated {new Date(feed.updated).toLocaleString()}.</span>
        : feed.cached ? <span>Showing a saved copy.</span> : null}{" "}
      <button className="product-button" style={{minHeight:44}} onClick={feed.reload}>Try again</button>
    </div>
  );
}

export default function FeedNotice({ clientFeed, appointmentFeed }) {
  return <>
    <Notice feed={clientFeed} name="clients" />
    <Notice feed={appointmentFeed} name="appointments" />
  </>;
}
