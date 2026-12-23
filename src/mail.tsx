import type { Child } from "hono/jsx";
import { COMPANY, FOR_WHOM, Notice, noticeText } from "./layout.tsx";
import { keepStopLink } from "./people.ts";

export type Mail = {
	subject: string;
	text: string;
	button: { label: string; url: string };
	after: string;
	/** Invitations and news can be stopped. Answers to something the person just did can't. */
	canStop: boolean;
	/** Someone who was invited hasn't seen what we do with feedback yet. */
	hasNotice?: true;
};

const FROM = { email: "feedback@two.gg", name: "Together We Own" };
export const STOP = "Stop emails from TWO Feedback";

export const confirmMail = (url: string, wantsUpdates: boolean): Mail => ({
	subject: "Confirm your feedback",
	text: `Thanks for telling us what you think. Press the button so we know this address is yours.${
		wantsUpdates
			? " You also asked for an email when there is something new to look at. Confirming turns that on."
			: ""
	}`,
	button: { label: "Confirm my feedback", url },
	after: "Didn't send any feedback? Ignore this email.",
	canStop: false,
});

export const signInMail = (url: string): Mail => ({
	subject: "Your link to TWO Feedback",
	text: "Press the button to open your private pages and see the feedback you sent. The link works once, for one hour.",
	button: { label: "Open TWO Feedback", url },
	after: "Didn't ask for this? Ignore this email.",
	canStop: false,
});

export const inviteMail = (url: string): Mail => ({
	subject: "What do you think of what we're making?",
	text: "Rick at Together We Own invited you to look at the shirts, art and games we're making and say what you like and what you don't. It works on a phone, and you can stop whenever you want.",
	button: { label: "Take a look", url },
	after: `Rick gave us your address for this invitation. It's up to you whether you take part, and it's for ${FOR_WHOM}. The link works for 60 days and is only for you, so please don't pass it on.`,
	canStop: true,
	hasNotice: true,
});

export const newsMail = (title: string, description: string, url: string): Mail => ({
	subject: `New to look at: ${title}`,
	text: `There's something new on this page. ${description}`,
	button: { label: "Take a look", url },
	after: "You get this email because you asked to hear when there's something new.",
	canStop: true,
});

const Row = ({ children }: { children: Child }) => (
	<p style="margin:0 0 20px;font:16px/1.5 Arial,sans-serif;color:#1c1614">{children}</p>
);

export async function sendMail(env: Env, to: { email: string; stop_token: string }, mail: Mail) {
	const stopUrl = mail.canStop && `${env.SITE_URL}/stop/${to.stop_token}`;
	const privacyUrl = `${env.SITE_URL}/privacy`;
	const html = (
		<div style="max-width:480px;margin:0 auto;padding:32px 20px">
			<Row>
				<strong>Together We Own</strong>
			</Row>
			<Row>{mail.text}</Row>
			<Row>
				<a
					href={mail.button.url}
					style="display:inline-block;padding:14px 22px;border-radius:10px;background:#ff9c36;color:#1d0b00;font-weight:bold;text-decoration:none"
				>
					{mail.button.label}
				</a>
			</Row>
			<Row>{mail.after}</Row>
			{mail.hasNotice && (
				<div style="font:14px/1.5 Arial,sans-serif;color:#1c1614">
					<Notice site={env.SITE_URL} />
				</div>
			)}
			<Row>
				{stopUrl && (
					<>
						<a href={stopUrl}>{STOP}</a>
						<br />
					</>
				)}
				<a href={privacyUrl}>What we do with your feedback</a>
				<br />
				{COMPANY}
			</Row>
		</div>
	);
	const lines = [
		"Together We Own",
		mail.text,
		`${mail.button.label}: ${mail.button.url}`,
		mail.after,
		mail.hasNotice && noticeText(env.SITE_URL),
		stopUrl && `${STOP}: ${stopUrl}`,
		`What we do with your feedback: ${privacyUrl}`,
		COMPANY,
	];
	if (mail.canStop) await keepStopLink(env.DB, to);
	await env.EMAIL.send({
		to: to.email,
		from: FROM,
		subject: mail.subject,
		html: `<!doctype html>${html}`,
		text: lines.filter(Boolean).join("\n\n"),
		headers: stopUrl
			? {
					"List-Unsubscribe": `<${stopUrl}>`,
					"List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
				}
			: undefined,
	});
}
