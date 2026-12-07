import PageView from "./PageView";

// Client page: it loads after the session is known, so the server never renders it.
export const instant = false;

export default function Page() {
  return <PageView />;
}
