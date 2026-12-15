export default function Loading() {
  return (
    <div className="page">
      <div className="feed-state" style={{ height: '60dvh' }}>
        <div>
          <p className="mono muted">Loading</p>
          <div className="progress-line" />
        </div>
      </div>
    </div>
  );
}
