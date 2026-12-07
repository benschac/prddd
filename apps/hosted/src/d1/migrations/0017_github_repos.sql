-- What GitHub last said about a repository: whether it is public, and its numeric ID, which survives a rename.
-- A repository GitHub answers 404 for has no ID here. `checked_at` is an ISO time; a row older than five minutes is asked again.
create table github_repos (owner text not null, repo text not null, repo_id integer, public integer not null,
  checked_at text not null, primary key (owner, repo));
