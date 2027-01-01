import type { Metadata } from "next";
import { Manrope, Inter, IBM_Plex_Mono } from "next/font/google";
import { ThemeProvider } from "@/components/theme/ThemeProvider";
import "./globals.css";

const manrope = Manrope({
  subsets: ["latin"],
  weight: ["600", "700", "800"],
  variable: "--font-manrope",
  display: "swap",
});

const inter = Inter({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  variable: "--font-inter",
  display: "swap",
});

const ibmPlexMono = IBM_Plex_Mono({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  variable: "--font-ibm-plex-mono",
  display: "swap",
});

export const metadata: Metadata = {
  metadataBase: new URL(
    process.env.NEXT_PUBLIC_SITE_URL || "https://formfactor.giogames.fun"
  ),
  title: "FormFactor — AI-Powered Product Engineering & Manufacturing Platform",
  description:
    "Turn natural-language product ideas into real 3D designs, editable engineering files, and verified manufacturing workflows.",
  icons: {
    icon: [
      { url: "/brand/web/favicon.svg", type: "image/svg+xml" },
      { url: "/brand/web/favicon-32x32.png", sizes: "32x32", type: "image/png" },
      { url: "/brand/web/favicon-16x16.png", sizes: "16x16", type: "image/png" },
    ],
    apple: "/brand/web/apple-touch-icon.png",
  },
  openGraph: {
    title: "FormFactor — Your ideas deserve to become real.",
    description:
      "Describe it. Design it. Validate it. Manufacture it. Parametric CAD, geometry validation, and STEP/STL/GLB/CadQuery exports.",
    images: ["/brand/social/og-card.svg"],
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      data-theme="dark"
      className={`${manrope.variable} ${inter.variable} ${ibmPlexMono.variable} dark`}
      suppressHydrationWarning
    >
      <body className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)] antialiased">
        <ThemeProvider>{children}</ThemeProvider>
      </body>
    </html>
  );
}
