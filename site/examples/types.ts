import type { BrowserExportType, BrowserOutputFormat } from '../utils/wrap-output';

export type ShowcaseCategoryId =
	| 'composition'
	| 'conditional'
	| 'output'
	| 'diagnostics';

export type ShowcaseMode = 'preprocess' | 'link' | 'compile-memory';

export type ShowcaseTransform = 'none' | 'minify' | 'prettify' | 'obfuscate';

export type ShowcaseControlValue = boolean | string;

export type ShowcaseToggleControl = {
	type: 'toggle';
	id: string;
	label: string;
	defaultValue: boolean;
	description?: string;
};

export type ShowcaseSelectOption = {
	value: string;
	label: string;
};

export type ShowcaseSelectControl = {
	type: 'select';
	id: string;
	label: string;
	options: readonly ShowcaseSelectOption[];
	defaultValue: string;
	description?: string;
};

export type ShowcaseControl = ShowcaseToggleControl | ShowcaseSelectControl;

export type ShowcaseControlValues = Record<string, ShowcaseControlValue>;

export type ShowcaseResolvedPlan = {
	fixtures: Record<string, string>;
	entry: string | string[];
	mode: ShowcaseMode;
	format: BrowserOutputFormat;
	exportType?: BrowserExportType;
	transform: ShowcaseTransform;
};

export type ShowcaseExample = {
	key: string;
	category: ShowcaseCategoryId;
	name: string;
	description: string; // Markdown (relative doc links point to documentation.html#<slug>)
	fixtures: Record<string, string>; // Default virtual paths -> WGSL+
	entry: string | string[];
	mode: ShowcaseMode;
	controls?: readonly ShowcaseControl[];
	defaultFormat?: BrowserOutputFormat;
	defaultExportType?: BrowserExportType;
	defaultTransform?: ShowcaseTransform;
	expectError?: boolean;
	showTransformComparison?: boolean;
	/** Optional pure hook mapping base example + control values to a fresh run plan. */
	resolvePlan?: (
		baseFixtures: Readonly<Record<string, string>>,
		values: Readonly<ShowcaseControlValues>,
	) => ShowcaseResolvedPlan;
};

export type ShowcaseCategory = {
	id: ShowcaseCategoryId;
	title: string;
	examples: readonly ShowcaseExample[];
};

export type ShowcaseRegistry = {
	categories: readonly ShowcaseCategory[];
	examples: readonly ShowcaseExample[];
};

export type ShowcaseMetrics = {
	wallTimeMs: number;
	inputBytes: number;
	outputBytes: number;
	lineCount: number;
};

export type TransformSizeEntry = {
	transform: ShowcaseTransform;
	label: string;
	bytes: number;
	deltaBytes: number;
	deltaPercent: number;
	preservesMainEntrypoint: boolean;
};

export type ShowcaseDiagnostic = {
	name: string;
	message: string;
	file?: string;
	line?: number;
	column?: number;
	isWgslPlusError: boolean;
};

export type ShowcaseRunResult = {
	plan: ShowcaseResolvedPlan;
	ok: boolean;
	output: string;
	outputLanguage: 'wgsl' | 'js' | 'ts';
	pipelineLabel: string;
	diagnostic?: ShowcaseDiagnostic;
	metrics: ShowcaseMetrics;
	transformComparison?: readonly TransformSizeEntry[];
};

export type ShowcaseRouteResult =
	| { kind: 'example'; example: ShowcaseExample }
	| { kind: 'unknown'; rawKey: string };

export type PreprocessFn = (code: string) => string;
