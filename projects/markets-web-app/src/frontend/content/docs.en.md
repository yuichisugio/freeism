# Docs

Freeism Markets is an auction where you can sell and bid on goods and services with points for each evaluation criterion.

## Getting ready {#preparation}

1. Press “Log in” and continue with Google or GitHub. If you are new, this also registers you.
2. Set your display name in [Settings](/settings).
3. Link Freeism Points under [Points connections](/settings/points-connection) in Settings.

You need a Points connection to sell, bid, or buy now. A Points user you linked is called a Points account. You can link more than one, and choose which to use when you sell or bid.

You can search and view auctions without logging in.

## Selling {#sell}

Enter the following in the [Sell](/auctions/new) form.

- Title and description (optional). The title can have up to 120 characters, and the description up to 4,000. In the description, write how the item will be handed over or the service you will use.
- Reference URLs (optional). You can add up to 5 `https` URLs, one per line.
- The Points account to sell with, and the points used for bidding. Search for packages and evaluation criteria and choose them. If you choose two or more, enter the weight of each as an integer.
- Quantity, from 1 to 500.
- Start and end date and time
- Buy-now price (optional). This is the price per item. You can set it when all the evaluation criteria you chose allow buying now.
- End time extension (optional). If a bid changes the ranking or price just before the end, the end time is extended.

You can add more auctions to the form and create them all at once. At the end, check the start and end times and the length of the auction on the review screen.

Points paid by winners are consumed. They are not given to the seller.

### Editing or cancelling an auction

Before an auction starts, you can edit or cancel it from its screen. After it starts, you can do neither.

### Selling many items with a CSV file

On the Sell screen, choose “CSV” and select a CSV file with one auction per row. The content is checked, and any errors are listed with their row and column. If there is even one error, no row is listed for sale.

The file must be UTF-8, up to 5 MiB, and up to 1,000 rows. Write the following column names in the first row.

- `title`: title (required), up to 120 characters
- `description`: description, up to 4,000 characters
- `externalUrls`: reference URLs. Separate two or more with a space.
- `pointsConnectionId`: ID of the connection of the Points account to sell with (required). You can find it on the Points connections screen in Settings.
- `pointPackages`: `ID:weight` of packages. Separate two or more with `;`.
- `evaluationCriteria`: `ID:weight` of evaluation criteria. Separate two or more with `;`.
- `quantity`: quantity (required)
- `startsAt`: start date and time (required). Include the time difference from UTC, as in `2026-07-11T21:00:00+09:00`.
- `endsAt`: end date and time (required)
- `buyNowPrice`: buy-now price per item
- `extensionThresholdSeconds`: remaining seconds in which a bid extends the end time
- `extensionDurationSeconds`: seconds added per extension
- `maxExtensions`: maximum number of extensions

Write `pointPackages`, `evaluationCriteria`, or both. If they contain only one item in total, you can omit `:weight`. The end time extension is set when all three of its columns are filled in.

## Bidding {#bid}

Open the auction you want to bid on from [Find auctions](/auctions).

1. Enter your price per item and the quantity.
2. The first time you bid in an auction, choose the Points account to pay with. After your first bid or purchase, you cannot change the account you pay with in that auction.
3. On the review screen, check the maximum amount you may have to pay, and confirm the bid.

Your price must be a multiple of the bidding unit set for each auction. A confirmed bid cannot be cancelled, and you cannot lower its price or quantity later.

Points are not debited when you bid. If your balance is not enough at the settlement after the end, you are removed from the winners and the black count on your public profile increases by one.

### Automatic bidding

When you set an automatic bidding limit, Markets bids for you, within the limit, up to the price that wins the quantity you want. It stops at the price that is needed, and does not start from the limit. Other people cannot see your limit.

You can change the limit or turn off automatic bidding on the auction screen. Bids that are already confirmed remain after you turn it off.

### Buying now

In an auction with a buy-now price, you can buy at that price without waiting for the end. The purchase succeeds only if the entire quantity you specified can be bought. Until the result is decided, other bids and purchases in that auction are paused.

## Winners and winning prices {#price}

The quantity each bidder wants is assigned from the highest price down. For the same price, the earlier bid comes first. If the quantity runs short, the last winner gets only what is left.

Winning prices are based on the highest price among people who could not win some or all of the quantity they wanted. That price is the base price.

- Winners who reached the base price before that person pay the base price.
- Winners who reached the base price after that person pay the base price plus one bidding unit.
- If everyone wins the quantity they wanted, the winning price is 0.

### Example: 3 items and four bids for one item each

A bids 10, B bids 8, C bids 6.5, and D bids 6. The bidding unit is 0.5.

A, B, and C win. The base price is 6, the bid of D, who did not win. Anyone who bid 6 or more before D pays 6, and anyone who bid 6 or more after D pays 6.5.

If you win more than one item, you pay the winning price per item multiplied by the quantity.

## Settlement {#settlement}

When an auction ends, the points needed are debited together from the Points balances of the winners. When the debit succeeds, the wins are final.

People whose balance is not enough, or whose Points connection is no longer active, are removed from the winners. Winners and winning prices are then decided again with the remaining bids.

You can check the results in [Notifications](/notifications) and [Your settlements](/me/histories/settlements).

## Handing over items {#handover}

The seller and the winner hand over items outside Markets. With a winning claim, the seller can check that the person who contacted them is the winner.

1. The winner issues a verification URL on the settlement screen.
2. The winner pastes the URL where only the seller can see it, such as the order note of an external shopping site.
3. The seller opens the URL and logs in. If the seller received a claim code instead of the URL, they paste it on the [Verify a winning claim](/claims/verify) screen.
4. The seller checks that the winning claim is valid and is for their own auction, and then hands over the item.

The verification URL is shown only right after it is issued. If you lose it, reissue it. When you reissue it, the previous URL and claim code stop working.

### Handing over in person

When you meet in person, for example for a hotel or a car, the winner opens the settlement screen from [Your settlements](/me/histories/settlements) and shows it to the seller. Only the seller and the winner can open the settlement screen.

### Checking the account name of the other person

You can also compare the account names on the public profile with the account name of the person you are talking to on the external service. The winner shows account names in one of these ways.

- Under [Accounts connections](/settings/accounts-connection) in Settings, show accounts whose ownership was verified. They are marked “Verified by Accounts”.
- Under the profile in Settings, register a service name and an account name. They are marked “Self-declared”.

### Announcing a win on GitHub and elsewhere

Winners can copy the Markdown of a badge on the settlement screen and paste it into an issue or a pull request. Other people can also make an image that looks the same, so use the account names on the profile to confirm who a person is.

## Reviewing {#review}

After a settlement is final, the seller and the winner can review each other on the settlement screen. Give 1 to 5 stars, and add a comment if you like. You can edit your review later.

Anyone can see your review on the public profile of the other person.
