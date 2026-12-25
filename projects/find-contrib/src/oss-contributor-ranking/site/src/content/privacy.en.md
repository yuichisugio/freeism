This Privacy Policy (the "Policy") sets out how Freeism OSS Contributor Ranking Operations (the "Operator") handles information about individuals in the OSS Contributor Ranking (the "Site").
The Japanese version of the Policy is the authoritative text, and this English version is a translation for reference.
If the two versions differ, the Japanese version prevails.

## Article 1 (Scope)

1. The Policy applies to the Site and to the input and result data of the calculation that is published for the Site (the "Published Data").
2. Other services such as Freeism Points are governed by their own privacy policies.

## Article 2 (Information We Handle)

The Operator handles the following information.

1. Information about open source contributors: From public data, the Operator collects GitHub usernames and the number of commits, pull requests, and issues for each project, and calculates points and ranks. For people who were checked for being an automated account, the numeric GitHub ID and the result of the judgment are also stored.
2. Information handled temporarily for that judgment: The name and bio in public GitHub profiles are used only to detect automated accounts and are not stored.
3. Information not stored: Email addresses and commit display names contained in responses from the sources are discarded before anything is stored.
4. Communication information from browsing: To deliver the Site, Cloudflare processes the source IP address, URL, User-Agent, and similar details.
5. Inquiry information: contact details and content of inquiries, and information needed to verify identity.

## Article 3 (Names You Search For)

1. A name entered in the search field of the Site is not sent to the server. It is processed in the browser and placed only after the `#` in the URL.
2. To show a result, the browser fetches a file labeled with the first three digits of a hash calculated from the name. The file contains the results of everyone whose hash starts with the same three digits. There are 4,096 possible values, and the value alone does not determine which name was searched for.
3. After you open a link to an external site such as GitHub, the handling of information follows the terms of that site.

## Article 4 (Purposes of Use)

The Operator uses the information it handles for the following purposes.

1. Information about open source contributors is used to calculate points and ranks, to publish them on the Site and in the Published Data, and to improve the formula.
2. Communication information from browsing is used to deliver and protect the Site.
3. Inquiry information is used to respond to inquiries, to correct mistakes, and to handle requests to be hidden and other requests from the person concerned.
4. The Operator does not use the collected information to send advertising or to sell personal information.

## Article 5 (Scope of Publication)

1. The Site and the Published Data make public GitHub usernames, numeric GitHub IDs (only for people checked under Article 2, item 1), activity counts, points, ranks, and the results of detecting automated accounts.
2. Anyone can obtain the Published Data and use it under the terms of CC BY-SA 4.0.
3. The page for individual results carries an instruction asking search engines not to index it.

<h2 id="hide">Article 6 (Requests to Be Hidden)</h2>

1. You can ask for your own result to be hidden. Requests are accepted at the private email contact in Article 12. Do not write them in a public issue.
2. State the GitHub username concerned in the request, together with any GitHub usernames you used before. To confirm your identity, the Operator asks you to temporarily set a string it specifies in your GitHub profile.
3. The Operator removes the person from the ranks and search on the Site and from the Published Data, including past versions. The activity counts are kept for each project as "hidden" so that the points of other people do not change.
4. GitHub usernames contained in names of projects (`{owner}/{repo}`, package names, and Go module names) are kept to identify the project.
5. The Operator cannot erase Published Data that third parties obtained before it was replaced.

## Article 7 (Information Exchanged with External Services)

### ecosyste.ms, GitHub, and Go module services

- Purpose: obtaining the public data used as input for the calculation
- Information sent: the packages, repositories, and GitHub usernames concerned
- Information received: the information in Article 2, items 1 through 3

### Cloudflare

- Purpose: delivering and protecting the Site
- Information exchanged: the content of communications with the Site and the information in Article 2, item 4

### GitHub Releases

- Purpose: distributing the Published Data
- Information sent: the information in Article 5, paragraph 1

## Article 8 (Provision to Third Parties)

The Operator does not provide personal information to third parties without the consent of the person concerned, except for the publication in Article 5, the exchanges in Article 7, and cases based on laws and regulations.

## Article 9 (Handling Outside Japan)

Cloudflare and GitHub, which the Site uses, may handle information at locations including outside Japan.
For how they handle information, see [Cloudflare's Privacy Policy](https://www.cloudflare.com/policies/privacy/) and the [GitHub General Privacy Statement](https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement).

## Article 10 (Information Stored in the Browser)

The Site does not use cookies or browser storage and does not perform access analytics.

## Article 11 (Retention and Requests)

1. Information about open source contributors is retained without a time limit so that anyone can repeat the same calculation.
2. The GitHub usernames of people who were hidden are retained without a time limit, in a form that is not public, so that they stay hidden in later calculations.
3. You can request the Operator to notify you of the purposes of use of your retained personal information, and to disclose, correct, add to, delete, suspend the use of, erase, or stop providing it to third parties. Requests are accepted at the private email contact in Article 12.
4. After confirming the identity of the requester, the Operator responds based on the law. If it cannot respond to a request, it tells the person the reason.
5. The Operator answers without delay, upon request, the matters required by law, such as the name and address of the Operator.

<h2 id="contact">Article 12 (Contact)</h2>

1. Mistakes in points or judgments and inquiries that do not include personal information are accepted at [Issues](https://github.com/yuichisugio/freeism/issues) of the public repository. What you write in Issues is public.
2. Requests to be hidden, inquiries that include personal information, and the requests in Article 11 are accepted at the private email contact [privacy@example.invalid](mailto:privacy@example.invalid).

## Article 13 (Notice of Changes)

When the Operator changes the Policy, it posts the changed text, a description of the changes, and the effective date on this page in both Japanese and English before the effective date.

## Supplementary Provisions

The Policy takes effect on YYYY-MM-DD.
