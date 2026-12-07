-- The one GitHub rate budget every Worker shares: no call to GitHub is made before `until`, an ISO time.
-- The row is written when GitHub says the budget is spent; there is no row until then.
create table github_budget (id integer primary key check(id=1), until text not null);
