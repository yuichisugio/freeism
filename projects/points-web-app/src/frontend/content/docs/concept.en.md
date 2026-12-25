This page explains the ideas of Freeism and the roles of the three services that support it (Points, Accounts, and Markets), with concrete examples.

## The ideas of Freeism

In Freeism, "evaluators", who are separate from "consumers", give rewards to "suppliers". One person can take on more than one role.

- Suppliers: Provide goods, services, software, and so on. They basically provide them for free.
- Evaluators: Evaluate the contributions of suppliers and grant points according to the results.
- Consumers: Receive what suppliers provide.

A supplier's reward is decided by whether they contributed to an evaluation criterion, not by whether the people who receive their work can pay. This makes it possible to reward activities that cannot charge their users.

When something is provided for free, the number of people who want it may exceed what can be provided. Only in that case, consumers use the points they hold to take part in an auction and obtain the right to receive it first. Points used in an auction are consumed and do not become the supplier's reward.

## Evaluation criteria and packages

An evaluation criterion defines what is evaluated and how, and it represents a kind of points. Anyone can create evaluation criteria such as "Growth of open source" or "Cleaning the neighborhood". One activity can be evaluated from more than one evaluation criterion.

A package combines evaluation criteria and other packages with weights. Users can automatically pass part of the points they receive to the people evaluated in the evaluation criteria of the packages they have registered (auto distribution). For example, you can pass part of the evaluations you receive to the authors of the libraries you use.

## Roles of the three services

Each service is operated independently, and they connect through defined APIs.

### Points

Manages evaluations and points. It manages evaluation criteria and packages, grants and receives evaluations, performs auto distribution and redistribution, transfers, and exchanges, and debits points when auctions are settled. It provides an API to external apps based on the authorization of users.

### Accounts

Manages the registration of external accounts such as GitHub, the confirmation of their ownership, and the permission to provide information. Points uses the information Accounts provides within the permitted scope to match who the recipient of an evaluation is.

### Markets

Manages the creation and progress of auctions and the proofs of winning bids. At settlement, it sends the evaluation criteria and the required amounts of points for each winning bidder to Points, and Points checks balances and authorizations and debits the points.

## A concrete example

Let's follow the flow with A, an open source developer.

1. Evaluator E creates the evaluation criterion "Growth of open source" in Points. E becomes an administrator of this criterion.
2. E registers an evaluation of 100 for September 2026, addressed to the GitHub username `alice`. Because A has not registered yet, the evaluation is stored as "unclaimed" for `alice`.
3. A registers with Points using a Google account. In Accounts, A has confirmed that the GitHub account `alice` is hers and has allowed it to be provided to Points.
4. When A connects to Accounts on the settings screen of Points, she receives the evaluation of 100 addressed to `alice`. Her balance and evaluation total become 100.
5. Later, A registers a package that includes the evaluation criteria of the libraries she uses as an official package, and turns on auto distribution at 30%. From the evaluations she receives after that, 30% is automatically passed to the people evaluated in the criteria of the package, according to the size of their evaluations.
6. A takes part in an auction for a limited item on Markets and wins it for 60 points. When Markets sends the settlement to Points, Points debits 60 from A's balance. These points are consumed and do not become the seller's reward.

## Further discussion

The goals of Freeism as a whole, its benefits and concerns, and detailed discussion of each mechanism are in the documentation of the [Freeism repository](https://github.com/yuichisugio/freeism). For the operations and calculation rules of Points, read [How to use](/docs/usage). For use from external apps, read [API](/docs/api).
