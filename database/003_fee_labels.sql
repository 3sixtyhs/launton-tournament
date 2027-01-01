-- 003: fee tier names as published for 2027
update public.fee_tiers set label = 'Super early bird' where valid_until = '2026-11-30';
update public.fee_tiers set label = 'Early bird' where valid_until = '2027-01-31';
update public.fee_tiers set label = 'Standard' where valid_until = '2027-04-30';
update public.fee_tiers set label = 'Late entry' where valid_until = '2027-05-31';
