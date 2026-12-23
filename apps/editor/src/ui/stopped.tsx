/** A page that has nothing to show yet, or cannot go on: one title, one sentence on what to do. */
export function Stopped({ title, body }: { title: string; body: string }) {
  return (
    <main className="k-empty" style={{ height: "100%", alignContent: "center" }}>
      <h4>{title}</h4>
      <p className="c-2">{body}</p>
    </main>
  );
}
