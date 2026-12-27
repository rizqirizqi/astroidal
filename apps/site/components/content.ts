export const GITHUB_URL = "https://github.com/rizqirizqi/astroidal";
export const ISSUES_URL = "https://github.com/rizqirizqi/astroidal/issues";
export const LICENSE_URL = `${GITHUB_URL}/blob/main/LICENSE`;
export const INSTALL_COMMAND = "npx --yes astroidal@latest";

export const SKILL_INSTALL =
  "npx skills add rizqirizqi/astroidal --skill astroidal -y";

/** Once per repo: gitignore .astroidal/ only; does not reinstall the skill. */
export const REPO_SETUP = "npx --yes astroidal@latest init";

export const SKILLS_INSTALL = `${SKILL_INSTALL}\n${REPO_SETUP}`;

export const REVIEW_PROMPT = `Review with Astroidal. Do not add it as a dependency.

If the user has not named a change, commit, or pull request to review, ask what to review before mapping. Then run graph for that scope (for example graph, graph --pr N, graph --commit SHA, graph --staged, or graph --open):

npx --yes astroidal@latest graph

Follow the installed Astroidal skill: search the bug map and write .astroidal/findings.json. Then run:

npx --yes astroidal@latest rank

Reply with the score, Passed, Review, or Fix first, and the paths to .astroidal/review.md and .astroidal/constellation.html.`;

export const NAV_ITEMS = [
  { href: "#review", label: "Review" },
  { href: "#sky", label: "Map" },
  { href: "#score", label: "Score" },
  { href: "#setup", label: "Setup" },
  { href: "#questions", label: "Questions" },
] as const;

export const WORKFLOW = [
  {
    index: "01",
    who: "Astroidal",
    tone: "tool",
    title: "Maps the change",
    text: "Directories become clouds. Imports and calls become lines. The stars are the symbols the diff actually touched.",
  },
  {
    index: "02",
    who: "Your agent",
    tone: "agent",
    title: "Looks for bugs",
    text: "It searches that map and writes findings. A finding has to name the symbol and quote a line that is in the change.",
  },
  {
    index: "03",
    who: "Astroidal",
    tone: "tool",
    title: "Scores the review",
    text: "The verdict is Passed, Review, or Fix first. Passed means the detail can be skipped. Review means coverage or agent confidence is still thin. Fix first means a quoted bug remains.",
  },
] as const;

export const SCOPES = [
  "Dirty worktree",
  "Clean branch",
  "Pull requests",
  "Stack",
  "One commit",
  "Staged",
] as const;

export const QUESTIONS = [
  {
    question: "Does Astroidal get added to the project?",
    answer:
      "No. Run the CLI with npx. Install the skill with npx skills add rizqirizqi/astroidal, then npx astroidal init once per repo to gitignore .astroidal. init alone can install the skill too if you do not use the skills CLI. Nothing writes package.json, a lockfile, or a module manifest.",
  },
  {
    question: "Who looks for the bugs?",
    answer:
      "Your agent. Astroidal maps the change and writes the packets. The agent searches those packets and writes .astroidal/findings.json. rank scores what still quotes a real line.",
  },
  {
    question: "What does Passed, Review, or Fix first mean?",
    answer:
      "Passed means rank found no cusp, every added block was checked, and every impact-surface agent score is at least 80, so a person can skip the detail. Review means there is no cusp, but a block was not checked or the agent is still below 80 on an impact surface. Fix first means rank kept a finding that quotes a real line.",
  },
  {
    question: "What can one map cover?",
    answer:
      "A dirty worktree, including untracked files. A clean branch against its default base. A batch of pull requests, the stack under the current one, a single commit, or staged changes. A batch stays one map, and each pull request also gets Passed, Review, or Fix first.",
  },
  {
    question: "What do the shapes mean?",
    answer:
      "A cyan circle is logic. A violet diamond is a contract. A square is text. A ring is an orbit neighbor. A cloud is a directory. A violet dashed cloud is a group named in the review. A line is an import or a call.",
  },
  {
    question: "What does a pull request show?",
    answer:
      "comment writes one pull request comment with the score, the verdict, and the cusp paths. A batch lists a verdict for each pull request. It does not approve, merge, or request reviewers. The map stays at .astroidal/constellation.html.",
  },
  {
    question: "Where is the source, and what license is it?",
    answer:
      "The source is on GitHub and the license is MIT. Questions and bugs go to the issue tracker. This page is the map’s front door, not a second manual.",
  },
] as const;
