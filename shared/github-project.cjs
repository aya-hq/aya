exports.CLONE_FOLDER_EXISTS = "Folder already exists. Use Browse to choose another parent folder.";

// Match the original spelling, before URL parsing can resolve dot segments.
exports.githubProjectName = (url) => {
  const match = /^https:\/\/github\.com\/[a-z\d][a-z\d-]*\/([a-z\d_.-]+)\/?$/i.exec(url);
  const name = match?.[1].replace(/\.git$/i, "");
  return name && name !== "." && name !== ".." && name.toLowerCase() !== ".git" ? name : null;
};
