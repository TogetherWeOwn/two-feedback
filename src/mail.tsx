import type { Child } from "hono/jsx";

export type Mail = {
	subject: string;
	text: string;
	button: { label: string; url: string };
	after: string;
};

const FROM = { email: "feedback@two.gg", name: "Together We Own" };

export const confirmMail = (round: string, url: string, wantsUpdates: boolean): Mail => ({
	subject: `Confirm your feedback on ${round}`,
	text: `Thanks for looking at ${round}. Press the button so we know this address is yours.${
		wantsUpdates
			? " You also asked for an email when there is something new to look at. Confirming turns that on."
			: ""
	}`,
	button: { label: "Confirm my feedback", url },
	after: "Didn't send any feedback? Ignore this email. We'll delete your address after 30 days.",
});

export const signInMail = (url: string): Mail => ({
	subject: "Your link to TWO Feedback",
	text: "Press the button to open your private pages and see the feedback you sent. The link works once, for one hour.",
	button: { label: "Open TWO Feedback", url },
	after: "Didn't ask for this? Ignore this email.",
});

export const inviteMail = (round: string, url: string): Mail => ({
	subject: `What do you think of ${round}?`,
	text: `You're invited to look at ${round} and tell us what you like and what you don't. It works on a phone, and you can stop whenever you want.`,
	button: { label: "Take a look", url },
	after: "This link is only for you, so please don't pass it on.",
});

export const newRoundMail = (round: string, description: string, url: string): Mail => ({
	subject: `New to look at: ${round}`,
	text: `${description} Tell us what you like and what you don't.`,
	button: { label: "Take a look", url },
	after: "You get this email because you asked to hear about new rounds.",
});

const Row = ({ children }: { children: Child }) => (
	<p style="margin:0 0 20px;font:16px/1.5 Arial,sans-serif;color:#1c1614">{children}</p>
);

export async function sendMail(env: Env, to: string, mail: Mail, stopUrl?: string) {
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
			{stopUrl && (
				<Row>
					<a href={stopUrl}>Stop these emails</a>
				</Row>
			)}
		</div>
	);
	const lines = [
		"Together We Own",
		mail.text,
		`${mail.button.label}: ${mail.button.url}`,
		mail.after,
	];
	if (stopUrl) lines.push(`Stop these emails: ${stopUrl}`);
	await env.EMAIL.send({
		to,
		from: FROM,
		subject: mail.subject,
		html: `<!doctype html>${html}`,
		text: lines.join("\n\n"),
		headers: stopUrl
			? {
					"List-Unsubscribe": `<${stopUrl}>`,
					"List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
				}
			: undefined,
	});
}
