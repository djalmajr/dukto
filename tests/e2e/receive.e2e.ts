import { type ChildProcess, spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, test as base, expect } from "e2e";
import type { TauriFixtures } from "e2e-tauri";
import { cliPath, quicPort } from "./environment.ts";

interface Sending {
	/** Settles when the command-line tool exits, with its exit code and its output. */
	readonly result: Promise<{ code: number | null; output: string }>;
}

interface Fixtures {
	/** The folder where the app saves files. */
	destination: string;
	/** Sends a file to the app from the command-line tool, as another device. */
	send: (name: string, content: Buffer) => Sending;
}

const test = base.extend<TauriFixtures>().extend<Fixtures>({
	destination: async ({ tauri }, use) => {
		const settings = (await tauri.invoke("get_settings")) as { destination_dir: string };
		await use(settings.destination_dir);
	},
	// biome-ignore lint/correctness/noEmptyPattern: the runner reads the names of the fixtures here.
	send: async ({}, use) => {
		const directory = mkdtempSync(path.join(tmpdir(), "dukto-e2e-"));
		const senders: ChildProcess[] = [];
		try {
			await use((name, content) => {
				const file = path.join(directory, name);
				writeFileSync(file, content);
				const sender = spawn(cliPath, [
					"--json",
					"--data-dir",
					path.join(directory, "identity"),
					"--name",
					"Test sender",
					"send",
					"--address",
					`127.0.0.1:${quicPort}`,
					"--timeout",
					"60",
					file,
				]);
				senders.push(sender);
				let output = "";
				sender.stdout.on("data", (text) => {
					output += text;
				});
				sender.stderr.on("data", (text) => {
					output += text;
				});
				const result = new Promise<{ code: number | null; output: string }>((resolve, reject) => {
					sender.once("error", reject);
					sender.once("close", (code) => resolve({ code, output }));
				});
				result.catch(() => {}); // The test that waits for it reports the failure.
				return { result };
			});
		} finally {
			for (const sender of senders) sender.kill();
			rmSync(directory, { recursive: true, force: true });
		}
	},
});

// A fresh page has no cards from the test before.
test.afterEach(async ({ app }) => {
	await app.clearState();
});

test("accept-a-transfer: the file is saved only after Accept", async ({
	app,
	destination,
	screen,
	send,
}) => {
	await app.open();
	const before = readdirSync(destination);
	const name = `${randomUUID()}.bin`;
	const content = randomBytes(300 * 1024);

	const sending = send(name, content);
	const request = screen.getByRole("dialog", "Incoming transfer");
	await expect(request).toBeVisible({ timeout: 15_000 });
	await expect(request.getByText("1 item · 300.0 KB")).toBeVisible();
	await expect(request.getByText("Test sender")).toBeVisible();
	expect(readdirSync(destination)).toEqual(before);

	await request.getByRole("button", "Accept").tap();

	await expect(request).toBeHidden();
	await expect(screen.getByText("Received", { exact: false })).toBeVisible({ timeout: 15_000 });
	const { code, output } = await sending.result;
	expect(output).toContain('"event":"sent"');
	expect(code).toBe(0);
	expect(readdirSync(destination).sort()).toEqual([...before, name].sort());
	expect(readFileSync(path.join(destination, name)).equals(content)).toBe(true);
});

test("reject-a-transfer: Reject saves nothing and tells the sender", async ({
	app,
	destination,
	screen,
	send,
}) => {
	await app.open();
	const before = readdirSync(destination);

	const sending = send(`${randomUUID()}.bin`, randomBytes(300 * 1024));
	const request = screen.getByRole("dialog", "Incoming transfer");
	await expect(request).toBeVisible({ timeout: 15_000 });
	await request.getByRole("button", "Reject").tap();

	await expect(request).toBeHidden();
	const { code, output } = await sending.result;
	expect(output).toContain('"event":"error"');
	expect(output).toMatch(/reject/i);
	expect(code).toBe(1);
	expect(readdirSync(destination)).toEqual(before);
	await expect(screen.getByText("Received", { exact: false })).toHaveCount(0);
});
