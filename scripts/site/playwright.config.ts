import base from "../../playwright.config";

// Takes the pictures for aya.codes: npx playwright test -c scripts/site
export default { ...base, testDir: ".", projects: undefined, workers: 3, fullyParallel: true, reporter: [["list"]] };
