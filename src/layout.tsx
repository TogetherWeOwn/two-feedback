import type { Child } from "hono/jsx";

export const COMPANY = "TWO Gaming LLC";
export const FOR_WHOM = "people aged 18 or older";

const NOTICE = [
	"TWO Feedback is for adults aged 18 or older. TWO Gaming LLC in the US uses your name or nickname, email, answers and notes to manage your feedback and decide what to improve. If we invited you, the organizer may have supplied your contact details. We rely on our interest in improving TWO and protecting the site. Product news is optional and needs your confirmation.",
	"Cloudflare hosts the site and handles email and spam checks. Our AI helper uses Anthropic’s Claude to review answers and notes. We leave out the name and email fields, but what you write can still identify you. Please leave out sensitive details and information about children.",
	"We normally keep each answer for two years after your last edit. You can view or delete feedback under [Your feedback](/you). Email legal@two.gg for a copy, correction, restriction, transfer, deletion or to object. You can withdraw consent, stop emails using the link in them and complain to your local data protection authority.",
];
const NOTICE_TITLE = "Your feedback at TWO";
const MORE = " See [How we use feedback](/privacy) for storage, providers and your choices.";
const LINK = /\[([^\]]+)\]\(([^)]+)\)/g;

/** The short notice. An email needs the site's address in its links. The privacy page doesn't link to itself. */
export const Notice = ({ site = "", isFull = false }: { site?: string; isFull?: boolean }) => (
	<>
		{!isFull && (
			<p>
				<strong>{NOTICE_TITLE}</strong>
			</p>
		)}
		{NOTICE.map((text, at) => {
			const isLast = at === NOTICE.length - 1;
			const parts = (isLast && !isFull ? text + MORE : text).split(LINK);
			return (
				<p>
					{parts.map((part, nth) => {
						if (nth % 3 === 0) return part;
						return nth % 3 === 1 && <a href={`${site}${parts[nth + 1]}`}>{part}</a>;
					})}
				</p>
			);
		})}
	</>
);

export const noticeText = (site: string) =>
	[NOTICE_TITLE, ...NOTICE]
		.join("\n\n")
		.concat(MORE)
		.replace(LINK, (_, label, path) => `${label} (${site}${path})`);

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
