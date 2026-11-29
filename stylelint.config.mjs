export default {
	// Generated from Homebrewery's own theme sources at build time; the bundled
	// styles.css (which includes them) is still checked.
	ignoreFiles: ["styles/homebrewery/upstream/**"],
	plugins: ["stylelint-no-unsupported-browser-features"],
	rules: {
		"plugin/no-unsupported-browser-features": [
			true,
			{
				browsers: ["electron >= 30"],
				severity: "warning",
			},
		],
	},
};
