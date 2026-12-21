import "./globals.css";
export const metadata = {
  title: "Relay · Incident investigation",
  description:
    "Investigate a sample outage, check the log lines behind a diagnosis and prepare an incident handoff. Try the guided demo without an API key.",
};
export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body className="min-h-screen antialiased">{children}</body>
    </html>
  );
}
