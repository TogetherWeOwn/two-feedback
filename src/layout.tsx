import type { Child } from "hono/jsx";

export const COMPANY = "TWO Gaming LLC, 709 Stewart St, Killeen, TX 76541, USA";
export const FOR_WHOM = "people aged 18 or older who live outside the UK and Europe";

export const Page = ({ title, nav, children }: { title: string; nav: Child; children: Child }) => (
	<html lang="en">
		<head>
			<meta charset="utf-8" />
			<meta name="viewport" content="width=device-width, initial-scale=1" />
			<meta name="robots" content="noindex" />
			<meta name="theme-color" content="#15100f" />
			<title>{title}</title>
			<link rel="stylesheet" href="/site.css" />
		</head>
		<body>
			<header class="top">{nav}</header>
			<main>{children}</main>
		</body>
	</html>
);

const DATE = new Intl.DateTimeFormat("en-US", {
	month: "long",
	day: "numeric",
	year: "numeric",
	timeZone: "UTC",
});

const TIME = new Intl.DateTimeFormat("en-US", {
	month: "short",
	day: "numeric",
	hour: "numeric",
	minute: "2-digit",
	timeZone: "America/Chicago",
});

export const day = (iso: string) => DATE.format(new Date(iso));
export const time = (at: number) => TIME.format(at);

export const plural = (count: number, one: string, many = `${one}s`) =>
	`${count} ${count === 1 ? one : many}`;
