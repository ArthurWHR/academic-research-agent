// Place a validated temp file at its final path without overwriting anything. A hard link is the
// preferred operation: it is atomic and fails with EEXIST if the destination exists. Filesystems
// without hard links fall back to COPYFILE_EXCL.

import { constants } from "node:fs";
import { copyFile, link, unlink } from "node:fs/promises";
import { DownloadFailure } from "./errors.ts";

export async function finalizeDownload(tempPath: string, destination: string): Promise<void> {
	try {
		await link(tempPath, destination);
		await unlink(tempPath).catch(() => {});
		return;
	} catch (error) {
		const code = (error as NodeJS.ErrnoException).code;
		if (code === "EEXIST") throw fileExists(destination);
		if (!isLinkUnsupported(code)) throw mapPlacementError(error);
	}
	try {
		await copyFile(tempPath, destination, constants.COPYFILE_EXCL);
		await unlink(tempPath).catch(() => {});
	} catch (error) {
		const code = (error as NodeJS.ErrnoException).code;
		if (code === "EEXIST") throw fileExists(destination);
		// COPYFILE_EXCL created the destination before failing. Remove the partial file so a
		// later run cannot mistake it for a complete download.
		await unlink(destination).catch(() => {});
		throw mapPlacementError(error);
	}
}

function isLinkUnsupported(code: string | undefined): boolean {
	return (
		code === "EPERM" ||
		code === "EACCES" ||
		code === "ENOTSUP" ||
		code === "EOPNOTSUPP" ||
		code === "EXDEV" ||
		code === "ENOSYS" ||
		code === "EMLINK"
	);
}

function fileExists(destination: string): DownloadFailure {
	return new DownloadFailure("file_exists", `Destination already exists: ${destination}`);
}

function mapPlacementError(error: unknown): DownloadFailure {
	const code = (error as NodeJS.ErrnoException).code;
	if (code === "ENOSPC") {
		return new DownloadFailure("insufficient_space", "The disk is full");
	}
	if (code === "EACCES" || code === "EPERM" || code === "EROFS") {
		return new DownloadFailure("permission", "The download directory is not writable");
	}
	if (code === "EBUSY" || code === "ETXTBSY") {
		return new DownloadFailure("file_locked", "The destination file is locked");
	}
	if (code === "ENOENT") {
		return new DownloadFailure("invalid_destination", "The destination directory does not exist");
	}
	return new DownloadFailure(
		"unknown",
		error instanceof Error ? error.message : String(error),
	);
}
