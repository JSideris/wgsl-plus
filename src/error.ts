export type WgslPlusErrorLocation = {
	file?: string;
	line?: number;
	column?: number;
};

/**
 * Format a source location for human-readable error messages.
 * Examples: `file.wgsl:12:3`, `file.wgsl:12`, `12:3`, `12`
 */
export function formatSourceLocation(origin?: WgslPlusErrorLocation): string | undefined {
	if (!origin) {
		return undefined;
	}

	const { file, line, column } = origin;
	const hasLine = line !== undefined && line !== null;
	const hasColumn = column !== undefined && column !== null;

	if (file && hasLine && hasColumn) {
		return `${file}:${line}:${column}`;
	}
	if (file && hasLine) {
		return `${file}:${line}`;
	}
	if (file && hasColumn) {
		return `${file}:${column}`;
	}
	if (file) {
		return file;
	}
	if (hasLine && hasColumn) {
		return `${line}:${column}`;
	}
	if (hasLine) {
		return `${line}`;
	}
	if (hasColumn) {
		return `${column}`;
	}
	return undefined;
}

/**
 * Error type for wgsl-plus pipeline failures with optional source location metadata.
 */
export class WgslPlusError extends Error {
	file?: string;
	line?: number;
	column?: number;

	constructor(message: string, location?: WgslPlusErrorLocation) {
		const prefix = formatSourceLocation(location);
		super(prefix ? `${prefix}: ${message}` : message);
		this.name = 'WgslPlusError';
		Object.setPrototypeOf(this, new.target.prototype);

		if (location?.file !== undefined) {
			this.file = location.file;
		}
		if (location?.line !== undefined) {
			this.line = location.line;
		}
		if (location?.column !== undefined) {
			this.column = location.column;
		}
	}
}
