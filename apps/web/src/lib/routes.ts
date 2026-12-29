/** Page addresses of one record. The id is a query value so the pages can be exported as static files. */
export const runHref = (id: string) => `/runs/view?id=${encodeURIComponent(id)}`;
export const experimentHref = (id: string) => `/experiments/view?id=${encodeURIComponent(id)}`;

/** The addresses used before (`/runs/<id>`), sent on to the new ones. `view` and `new` are pages of their own. */
export const OLD_ADDRESSES = [
  { source: "/runs/:id((?!view$)[^/.]+)", destination: "/runs/view?id=:id", permanent: false },
  { source: "/experiments/:id((?!view$|new$)[^/.]+)", destination: "/experiments/view?id=:id", permanent: false },
];
