import link from './tools/link';
import preprocessWgsl from './tools/preprocessing/preprocess-wgsl';

export interface AdvancedApi {
	/**
	 * Preprocess WGSL source: macros, undef, and conditional compilation.
	 */
	preprocess(code: string): string;
	/**
	 * Link WGSL files, recursively resolving `#include` directives.
	 */
	link(importFiles: string[]): string;
}

/**
 * Lower-level building blocks for callers that need steps of the pipeline
 * without the full `compile` flow.
 */
export const advanced: AdvancedApi = {
	preprocess: preprocessWgsl,
	link,
};
