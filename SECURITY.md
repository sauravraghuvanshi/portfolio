# Security

Found a security problem? Please [report it privately](https://github.com/sauravraghuvanshi/portfolio/security/advisories/new) instead of opening a public issue. Say what you did, what happened, and what you expected.

Only the version on `main`, which runs at <https://saurav-portfolio.azurewebsites.net>, is supported.

The Application Insights connection string in the page's code is public on purpose. It can only send data, and a daily cap limits how much.

Please don't load-test the live site or its AI features, and don't open or change data that isn't yours. To try things out, [run the site locally](README.md#run-it-locally): it works without any Azure account.
