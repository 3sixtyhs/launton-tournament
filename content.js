// Tournament wording, based on the club's rules and refund policy documents.
window.LYFC_CONTENT = {
  onTheDay: `
    <h2>Getting there and parking</h2>
    <div class="card">
      <p><strong>Launton Sports &amp; Social, Bicester Road, Launton, Bicester, OX26 5DP</strong></p>
      <ul>
        <li>Parking is in the field next to the club. The normal entrance to the pitches cannot be used.</li>
        <li>Parking costs £5 per vehicle. You can pay by cash or contactless card.</li>
      </ul>
    </div>
    <h2>Arriving and registration</h2>
    <div class="card table-scroll"><table>
      <thead><tr><th></th><th>Morning session</th><th>Afternoon session</th></tr></thead>
      <tbody>
        <tr><td><strong>Arrive from</strong></td><td>07:30</td><td>13:00</td></tr>
        <tr><td><strong>Managers' briefing</strong></td><td>08:45</td><td>13:45</td></tr>
        <tr><td><strong>First game</strong></td><td>09:00</td><td>14:00</td></tr>
      </tbody></table>
      <p class="small" style="margin-top:10px">When you arrive, register your team at the registration desk so we know you are here, and hand in your list of players.</p></div>
    <h2>Pitch layout</h2>
    <div class="card">
      <svg viewBox="0 0 1600 900" role="img" aria-label="Aerial photo of the ground. The BBQ and control hub are by the clubhouse in the bottom left corner, with the trophy stage just beyond. Pitches 1 and 2 are nearest the clubhouse, then pitches 3 and 4, with pitches 5 and 6 at the far end. Odd numbers are on the left, even numbers on the right." style="width:100%;height:auto;display:block;border-radius:10px">
        <image href="pitch-layout.jpg?v=1" x="0" y="0" width="1600" height="900" preserveAspectRatio="xMidYMid slice"/>
        <g font-family="inherit">
          <rect x="471" y="467" width="176" height="60" rx="14" fill="#2c3564" stroke="#fff" stroke-width="3"/><text x="559" y="511" text-anchor="middle" fill="#fff" font-size="38" font-weight="700">Pitch 1</text>
          <rect x="719" y="591" width="176" height="60" rx="14" fill="#2c3564" stroke="#fff" stroke-width="3"/><text x="807" y="635" text-anchor="middle" fill="#fff" font-size="38" font-weight="700">Pitch 2</text>
          <rect x="782" y="318" width="176" height="60" rx="14" fill="#2c3564" stroke="#fff" stroke-width="3"/><text x="870" y="362" text-anchor="middle" fill="#fff" font-size="38" font-weight="700">Pitch 3</text>
          <rect x="1030" y="399" width="176" height="60" rx="14" fill="#2c3564" stroke="#fff" stroke-width="3"/><text x="1118" y="443" text-anchor="middle" fill="#fff" font-size="38" font-weight="700">Pitch 4</text>
          <rect x="1092" y="181" width="176" height="60" rx="14" fill="#2c3564" stroke="#fff" stroke-width="3"/><text x="1180" y="225" text-anchor="middle" fill="#fff" font-size="38" font-weight="700">Pitch 5</text>
          <rect x="1303" y="237" width="176" height="60" rx="14" fill="#2c3564" stroke="#fff" stroke-width="3"/><text x="1391" y="281" text-anchor="middle" fill="#fff" font-size="38" font-weight="700">Pitch 6</text>
          <rect x="40" y="705" width="120" height="60" rx="14" fill="#f7ec61" stroke="#fff" stroke-width="3"/><text x="100" y="749" text-anchor="middle" fill="#1f2650" font-size="38" font-weight="700">BBQ</text>
          <rect x="125" y="812" width="250" height="60" rx="14" fill="#2c3564" stroke="#fff" stroke-width="3"/><text x="250" y="856" text-anchor="middle" fill="#fff" font-size="38" font-weight="700">Control hub</text>
          <rect x="405" y="828" width="230" height="60" rx="14" fill="#f7ec61" stroke="#fff" stroke-width="3"/><text x="520" y="872" text-anchor="middle" fill="#1f2650" font-size="38" font-weight="700">Trophies ↓</text>
        </g>
      </svg>
      <p class="small" style="margin-top:8px">Looking from the clubhouse, odd-numbered pitches are on the left and even-numbered pitches on the right. The control hub is next to the yellow BBQ gazebo by the clubhouse, and the trophy stage is just beyond it, off the bottom of the photo. Each pitch is 40 m by 30 m.</p>
    </div>
    <h2>What's at the tournament</h2>
    <div class="card">
      <ul>
        <li><strong>Hot food:</strong> burgers, lamb and mint burgers, chicken burgers, meat-free burgers, bacon and sausage baps.</li>
        <li><strong>Drinks:</strong> tea and coffee, slushies, water, and cold drinks from the bar.</li>
        <li><strong>The bar:</strong> alcoholic drinks can be bought from the bar, which opens at 11:00am. This is a children's event, so please drink sensibly.</li>
        <li>Sweet stall and ice cream stall.</li>
      </ul>
    </div>
    <h2>Important information for clubs</h2>
    <div class="card"><ul>
      <li>All teams must register a list of players at the registration desk on arrival.</li>
      <li>Clubs must make sure parental permission is in place for children to take part, in line with their club policies.</li>
      <li>Make sure photographic permission is in place for your club. There will be social media coverage during the competition.</li>
      <li>Coaches must know the number and location of their players at all times, be aware of any medical requirements and have access to contact information.</li>
      <li>Players need water bottles, shin pads and sun cream.</li>
      <li>Only nominated players and officials should be on the playing area.</li>
      <li>The organising committee reserves the right to refuse or withdraw entries where it believes this is necessary for the fairness and integrity of the competition.</li>
      <li>If you have a query during the tournament, visit the control hub.</li>
    </ul></div>
    <h2>First aid</h2>
    <div class="card"><p>The club will have dedicated first aiders and a defibrillator at the tournament on every day. Each team must also bring its own qualified first aider and first aid kit.</p></div>
    <h2>Dogs</h2>
    <div class="card"><p>Well-behaved dogs on a lead are allowed on the playing field, but we would prefer you to leave them at home and enjoy the football.</p></div>`,

  rules: (s) => `
    <h1>Tournament rules</h1>
    <p class="lede">Please also refer to the referees' guidelines on the day.</p>
    <h2>Squads and eligibility</h2>
    <div class="card"><ul>
      <li>All age groups play six-a-side. Only six players may be on the pitch at one time, one of whom must be a goalkeeper.</li>
      <li>Teams can name a squad of up to 8 players, all of whom can play during a match.</li>
      <li>Teams can use substitutes, but a player who has been substituted may not rejoin the same game.</li>
      <li>Players may only play for one team in the competition.</li>
      <li>Guest players are allowed, up to 2 per team.</li>
      <li>Academy, development centre, JPL and MJPL teams are not allowed to enter.</li>
    </ul></div>
    <h2>Match time</h2>
    <div class="card"><ul>
      <li>Group games last ${s.group_match_mins} minutes, with no half-time.</li>
      <li>Quarter-finals, semi-finals and finals last ${s.knockout_match_mins} minutes, with no half-time.</li>
      <li>Teams must be ready by their pitch 5 minutes before kick-off.</li>
    </ul></div>
    <h2>Kit and footballs</h2>
    <div class="card"><ul>
      <li>All players in a team must wear shirts of identical or similar colours, and appropriate footwear.</li>
      <li>If colours clash, the team named first must change shirts, wear them inside out, or wear bibs.</li>
      <li>Shin guards must be worn and covered entirely by the socks.</li>
      <li>The team named first provides the match ball.</li>
    </ul>
    <div class="table-scroll"><table>
      <thead><tr><th>Age group</th><th>Ball size</th></tr></thead>
      <tbody><tr><td>U7s to U11s</td><td>Size 3</td></tr><tr><td>U12s and U13s</td><td>Size 4</td></tr><tr><td>U14s and U15s</td><td>Size 5</td></tr></tbody>
    </table></div></div>
    <h2>Playing rules</h2>
    <div class="card"><ul>
      <li><strong>Kick-off:</strong> after a goal, the game restarts from the centre spot. Teams may not shoot directly at goal from any kick-off.</li>
      <li><strong>Offside:</strong> there is no offside rule.</li>
      <li><strong>Head height:</strong> the ball is allowed above head height.</li>
      <li><strong>Goalkeepers:</strong> the goalkeeper must throw or roll the ball back into play. They may not drop-kick it, or drop it to the ground and kick it.</li>
      <li><strong>Goal kicks:</strong> U7s to U10s take goal kicks from the edge of the box. U11s to U15s take them from the goal line.</li>
      <li><strong>Goalkeeper's area:</strong> outfield players may enter the area at either end, and goalkeepers may leave it.</li>
      <li><strong>Free kicks:</strong> opponents must be 5 yards away. All free kicks are direct, except for a back pass picked up by the goalkeeper or a goalkeeper kicking the ball out of their hands, which are indirect.</li>
      <li><strong>Corners:</strong> taken from the corner, with opponents 5 yards from the ball.</li>
      <li><strong>Penalties:</strong> the goalkeeper stays on the goal line and normal FA rules apply. The taker is allowed a one-yard step up to the ball.</li>
    </ul></div>
    <h2>Rules by age group</h2>
    <div class="card"><ul>
      <li><strong>Heading (U7s to U10s):</strong> no deliberate heading. A deliberate header is punished with an indirect free kick from where it happened. If it happens in the player's own penalty area, the free kick is taken from the nearest side line of the area. If the ball strikes the head unintentionally, play continues.</li>
      <li><strong>Retreat line (U7s to U10s):</strong> players retreat to the halfway line for goal kicks.</li>
      <li><strong>Pass-in or dribble-in (U7s to U10s):</strong> the ball must be stationary on the touchline where it left the pitch, with opponents at least 5 yards away. The kicker may touch the ball again before another player does. A goal cannot be scored directly from a pass-in.</li>
      <li><strong>Throw-in (U11s to U15s):</strong> normal overarm throw, both feet on or behind the touchline, with opponents 2 yards from the ball.</li>
    </ul></div>
    <h2>Points and league positions</h2>
    <div class="card">
      <ul>
        <li><strong>Win:</strong> ${s.points_win} points</li>
        <li><strong>Scoring draw</strong> (1-1, 2-2 and so on): ${s.points_score_draw} points each</li>
        <li><strong>Goalless draw</strong> (0-0): ${s.points_draw} point each</li>
        <li><strong>Defeat:</strong> 0 points</li>
      </ul>
      <p><strong>Teams that do not turn up:</strong> every team must register at the control hub on arrival. If a team is not on site, each of its unplayed league games is awarded to the other team as a 1-0 win with ${s.points_win} points. Games already played stand. If neither team is on site the game is not played and no points are given. Where teams are ranked across leagues, awarded games are left out so that no league gains an advantage.</p>
      <p>If teams finish level on points, positions are decided in this order:</p>
      <ol>
        <li>Head-to-head result between the tied teams (a mini-league of the games between them if three or more are tied)</li>
        <li>Goal difference</li><li>Goals scored</li><li>Fewest goals conceded</li>
        <li>If teams are still exactly level, a penalty shoot-out between them, run by the control hub</li>
      </ol>
      <p><strong>Cup and Plate:</strong> the top two in each league go into the Cup, and the third and fourth into the Plate.</p>
      <p>Where an age group has three leagues, six teams go into each competition. Teams finishing in the same position are ranked across the leagues on points, then goal difference, goals scored, fewest goals conceded, then a penalty shoot-out. The two best-ranked teams in each competition go straight to the semi-finals, and the other four play quarter-finals. Teams from the same league are kept apart in the quarter-finals where possible.</p>
      <p>League tables are provisional until the control hub confirms them. The knockout games are published once the tables are confirmed.</p>
      <p>The winning team is responsible for taking the score card to the control hub so the result can be processed.</p>
    </div>
    <h2>Quarter-finals, semi-finals and finals</h2>
    <div class="card">
      <p>If scores are level, one period of 3 minutes of extra time is played. If scores are still level, each team takes 3 penalties, then sudden death.</p>
      <ul>
        <li>Only players who were on the pitch at full time may take part in the shootout, including the goalkeeper. No substitutions are allowed once it has started.</li>
        <li>Teams take penalties alternately. The team that scores the most from its 3 penalties wins.</li>
        <li>In sudden death, each team takes one penalty at a time until one scores and the other misses.</li>
        <li>Every eligible player must take a penalty before anyone takes a second. Once all have taken one, start again in the same order.</li>
        <li>The goalkeeper must stay on the goal line until the ball is kicked, and may move from side to side. Coming off the line early can mean a retake if the penalty is missed.</li>
      </ul>
    </div>
    <h2>Misconduct</h2>
    <div class="card"><ul>
      <li>The competition uses yellow and red cards.</li>
      <li>Two yellow cards across the competition means the player is suspended from the next match.</li>
      <li>Two yellow cards in one match is a red card and the player is sent off.</li>
      <li>A player who receives a red card takes no further part in the competition.</li>
    </ul></div>
    <h2>Medals and trophies</h2>
    <div class="card"><ul>
      <li>U7s and U8s: medals for all players, plus a cup and a plate trophy.</li>
      <li>All other age groups: trophies for the winners and runners-up in the cup and plate competitions.</li>
    </ul></div>
    <h2>Disputes</h2>
    <div class="card"><ul>
      <li>The referee is responsible for enforcing the laws of the game.</li>
      <li>The organising committee makes the final decision on any matter raised, and will consider all sides fairly before deciding.</li>
      <li>Appeals must be lodged within 10 minutes of the end of the match, with £10, which is returned if the appeal is upheld.</li>
    </ul></div>`,

  privacy: `
    <h1>Privacy notice</h1>
    <p class="lede">What Launton Youth FC does with the details you give us on this site.</p>
    <div class="card">
      <p>Launton Youth FC runs this site and decides how the details are used. If you have a question, or want to see, correct or delete what we hold about you, email <a href="mailto:committee@launtonfc.co.uk">committee@launtonfc.co.uk</a>.</p>
    </div>
    <h2>What we collect, and why</h2>
    <div class="card table-scroll"><table>
      <thead><tr><th>What</th><th>Why</th><th>How long we keep it</th></tr></thead>
      <tbody>
        <tr><td><strong>Team entries:</strong> club and team name, the manager's name, email and mobile</td><td>To run your entry, send confirmations and tournament information, and contact you on the day</td><td>Until after the following year's tournament, so we can invite you to enter again. Team names and results stay on the site as a record</td></tr>
        <tr><td><strong>Team sheets:</strong> each player's name and date of birth, and their FAN number if given</td><td>To check players are registered and eligible for their age group</td><td>Deleted within 14 days of the end of the tournament</td></tr>
        <tr><td><strong>Payments:</strong> what was paid and when. We never see or store card numbers</td><td>To confirm your place and deal with refunds</td><td>Kept with the club's accounts for 6 years</td></tr>
        <tr><td><strong>Sponsors:</strong> business name, contact name, email, phone and logo</td><td>To arrange the sponsorship and send an invoice</td><td>Kept with the club's accounts for 6 years. Your name and logo are shown publicly, as agreed</td></tr>
        <tr><td><strong>Volunteers:</strong> name and mobile</td><td>To organise the rota and contact you on the day</td><td>Deleted within 14 days of the end of the tournament</td></tr>
        <tr><td><strong>Problem reports:</strong> what you tell us, and your contact details if you choose to give them</td><td>To deal with the problem</td><td>Deleted within 14 days of the end of the tournament, unless it is a welfare or safeguarding matter the club must keep a record of</td></tr>
      </tbody></table></div>
    <h2>Who can see it</h2>
    <div class="card">
      <ul>
        <li>Only the tournament organisers can see contact details, team sheets, payments and reports.</li>
        <li>The public site shows team and club names, fixtures, scores, tables and sponsors. It never shows players' names or anyone's contact details.</li>
        <li>Your private entry link opens your own entry and team sheet. Anyone you share it with can see and change them, so only share it with people who need it.</li>
        <li>We do not sell details or pass them to anyone for marketing. We may email team managers about next year's tournament. Tell us at any time if you would rather we did not.</li>
      </ul>
    </div>
    <h2>The companies that help us run the site</h2>
    <div class="card">
      <ul>
        <li><strong>Stripe</strong> takes card payments and sends receipts and invoices.</li>
        <li><strong>Supabase</strong> stores the tournament data.</li>
        <li><strong>Resend</strong> sends our emails.</li>
        <li><strong>GitHub</strong> hosts the pages of the site.</li>
      </ul>
      <p class="small">They handle details only on our behalf. Some of them store or process data outside the UK, under the safeguards UK data protection law requires.</p>
    </div>
    <h2>Children's details</h2>
    <div class="card">
      <p>Players' details are given to us by their team manager, who confirms that each player's parent or carer knows. We collect no medical information through this site. If you are a parent or carer and want your child's details checked or removed, email the committee.</p>
    </div>
    <h2>This site on your device</h2>
    <div class="card">
      <p>The site does not use advertising or tracking cookies. It remembers a few things on your own device, such as your chosen team and your entry link, so you do not have to find them again. Clearing your browser's site data removes them.</p>
    </div>
    <h2>Your rights</h2>
    <div class="card">
      <p>You can ask to see, correct or delete the details we hold about you, or object to how we use them. Email <a href="mailto:committee@launtonfc.co.uk">committee@launtonfc.co.uk</a>. If you are unhappy with our answer, you can complain to the Information Commissioner's Office at <a href="https://ico.org.uk" target="_blank" rel="noopener">ico.org.uk</a>.</p>
    </div>`,

  refunds: (s) => { const d = (x) => new Date(x + 'T12:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
    const next = (x) => { const n = new Date(x + 'T12:00:00'); n.setDate(n.getDate() + 1); return n.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }); };
    return `
    <h1>Refund policy</h1>
    <p class="lede">How refunds work if your team can no longer take part.</p>
    <div class="card table-scroll"><table>
      <thead><tr><th>When you ask</th><th>Refund</th></tr></thead>
      <tbody>
        <tr><td>On or before ${d(s.refund_full_until)}</td><td>Full refund, minus a £1 transaction fee</td></tr>
        <tr><td>${next(s.refund_full_until)} to ${d(s.refund_half_until)}</td><td>50% of the amount paid, minus a £1 transaction fee</td></tr>
        <tr><td>${next(s.refund_half_until)} onwards</td><td>No refund</td></tr>
      </tbody></table></div>
    <h2>How to request a refund</h2>
    <div class="card">
      <p>The quickest way is to withdraw your team from your own entry page, using the link in your entry email. The refund is worked out from the dates above and sent straight back to the card you paid with. It usually shows on your statement within 5 to 10 working days.</p>
      <p>If you cannot find your link, or you did not pay by card, email <a href="mailto:committee@launtonfc.co.uk">committee@launtonfc.co.uk</a> with the reason for your request. Refunds are processed within 14 business days of the request.</p>
      <p>The £1 deduction covers the transaction fees charged to the club.</p>
    </div>
    <h2>Ineligible entries</h2>
    <div class="card">
      <p>The tournament is not open to academies, development centres, JPL or MJPL teams. Where an entry is found to be ineligible, the organisers will withdraw it and refund the entry fee, minus the £1 transaction fee. Entries withdrawn on the day of the tournament will not be refunded.</p>
    </div>
    <h2>Weather and cancellation</h2>
    <div class="card">
      <p>No refunds are given if the tournament, or any part of it, is cancelled, delayed or abandoned because of bad weather or circumstances beyond the organisers' control.</p>
      <p>Where possible, the organisers will make reasonable efforts to rearrange fixtures, adjust schedules or reschedule the tournament in whole or in part. This cannot be guaranteed, and no refund is payable if rescheduling is not possible.</p>
      <p>By entering the tournament, teams acknowledge and accept this risk.</p>
    </div>`; }
};
