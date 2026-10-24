import { execFile, spawn } from "child_process";
import * as fs from "fs";
import * as path from "path";

export interface BookReadingDates {
	startDate: string; // YYYY-MM-DD
	endDate: string;   // YYYY-MM-DD
}

const STATS_DB_RELATIVE_PATH = ".adds/koreader/settings/statistics.sqlite3";
const KOREADER_PATH = "/mnt/onboard/.adds/koreader";
const SQLITE_LIB = `${KOREADER_PATH}/libs/libsqlite3.so.0`;
const STATS_DB_REMOTE = `${KOREADER_PATH}/settings/statistics.sqlite3`;

const LOCAL_QUERY = `
SELECT b.title,
       date(MIN(ps.start_time), 'unixepoch') as sd,
       date(MAX(ps.start_time), 'unixepoch') as ed
FROM page_stat ps
JOIN book b ON b.id = ps.id_book
GROUP BY ps.id_book;
`;

// LuaJIT FFI script. Runs on the Kobo, queries SQLite directly.
const REMOTE_LUA_SCRIPT = `
local ffi = require("ffi")
ffi.cdef[[
typedef struct sqlite3 sqlite3;
typedef struct sqlite3_stmt sqlite3_stmt;
int sqlite3_open(const char *filename, sqlite3 **ppDb);
int sqlite3_close(sqlite3 *db);
int sqlite3_prepare_v2(sqlite3 *db, const char *zSql, int nByte, sqlite3_stmt **ppStmt, const char **pzTail);
int sqlite3_step(sqlite3_stmt *pStmt);
int sqlite3_finalize(sqlite3_stmt *pStmt);
const char *sqlite3_column_text(sqlite3_stmt *pStmt, int iCol);
]]
local SQLITE_ROW = 100
local sq = ffi.load("${SQLITE_LIB}")
local db = ffi.new("sqlite3*[1]")
sq.sqlite3_open("${STATS_DB_REMOTE}", db)
local sql = "SELECT b.title, date(MIN(ps.start_time), 'unixepoch') as sd, date(MAX(ps.start_time), 'unixepoch') as ed FROM page_stat ps JOIN book b ON b.id = ps.id_book GROUP BY ps.id_book"
local stmt = ffi.new("sqlite3_stmt*[1]")
sq.sqlite3_prepare_v2(db[0], sql, -1, stmt, nil)
while sq.sqlite3_step(stmt[0]) == SQLITE_ROW do
  local t = ffi.string(sq.sqlite3_column_text(stmt[0], 0))
  local s = ffi.string(sq.sqlite3_column_text(stmt[0], 1))
  local e = ffi.string(sq.sqlite3_column_text(stmt[0], 2))
  print(t .. "|" .. s .. "|" .. e)
end
sq.sqlite3_finalize(stmt[0])
sq.sqlite3_close(db[0])
`;

function parseDatesOutput(output: string): Record<string, BookReadingDates> {
	const result: Record<string, BookReadingDates> = {};

	for (const line of output.split("\n")) {
		const trimmed = line.trim();
		if (!trimmed) continue;

		const parts = trimmed.split("|");
		if (parts.length < 3) continue;

		const title = parts[0] ?? "";
		const startDate = parts[1] ?? "";
		const endDate = parts[2] ?? "";

		if (title && startDate && endDate) {
			result[title] = { startDate, endDate };
		}
	}

	return result;
}

function execFileAsync(
	command: string,
	args: string[],
	timeoutMs: number
): Promise<string> {
	return new Promise((resolve, reject) => {
		execFile(command, args, { encoding: "utf-8", timeout: timeoutMs }, (error, stdout) => {
			if (error) reject(error);
			else resolve(stdout);
		});
	});
}

/**
 * Fetch reading dates from a locally mounted Kobo (USB).
 */
export async function getReadingDatesLocal(
	mountPath: string
): Promise<Record<string, BookReadingDates>> {
	const dbPath = path.join(mountPath, STATS_DB_RELATIVE_PATH);

	if (!fs.existsSync(dbPath)) return {};

	try {
		const output = await execFileAsync(
			"sqlite3",
			[dbPath, LOCAL_QUERY],
			10000
		);
		return parseDatesOutput(output);
	} catch {
		return {};
	}
}

/**
 * Fetch reading dates from a Kobo connected via SSH.
 * Pipes a LuaJIT script via stdin to the Kobo, which queries SQLite
 * using raw FFI and prints the results. No DB file transfer needed.
 */
export async function getReadingDatesSsh(
	ip: string,
	port: number,
	keyPath: string
): Promise<Record<string, BookReadingDates>> {
	const SSH_TIMEOUT_SECS = 10;

	return new Promise((resolve) => {
		const sshArgs = [
			"-o", "StrictHostKeyChecking=no",
			"-o", "UserKnownHostsFile=/dev/null",
			"-o", `ConnectTimeout=${SSH_TIMEOUT_SECS}`,
			"-o", "LogLevel=ERROR",
			"-T", "-x",
			"-p", String(port),
			"-i", keyPath,
			`root@${ip}`,
			`LD_LIBRARY_PATH=${KOREADER_PATH}/libs ${KOREADER_PATH}/luajit -`,
		];

		const proc = spawn("ssh", sshArgs, {
			stdio: ["pipe", "pipe", "pipe"],
			timeout: (SSH_TIMEOUT_SECS + 15) * 1000,
		});

		let stdout = "";
		proc.stdout.on("data", (data: Buffer) => {
			stdout += data.toString();
		});

		proc.on("close", () => {
			resolve(parseDatesOutput(stdout));
		});

		proc.on("error", () => {
			resolve({});
		});

		// Send the Lua script via stdin
		proc.stdin.write(REMOTE_LUA_SCRIPT);
		proc.stdin.end();
	});
}
