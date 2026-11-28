-- Migration 042: Custom descriptive wording for every distance equivalent
-- Displays directly beneath the multiplier (e.g. "22×" / "the length of Victoria Falls Bridge")
-- so members can immediately picture the distance without a duplicate summary sentence.

UPDATE distance_equivalents AS d
SET
  phrase = v.phrase,
  updated_at = NOW()
FROM (
  VALUES
    -- Wave 1 (15 places + 5 races)
    ('lekki_ikoyi_link_bridge', 'the length of Lekki-Ikoyi Link Bridge'),
    ('third_mainland_bridge', 'the length of Third Mainland Bridge'),
    ('6th_october_bridge', 'the length of 6th October Bridge'),
    ('victoria_falls_bridge', 'the length of Victoria Falls Bridge'),
    ('dubai_marina_walk', 'along Dubai Marina Walk'),
    ('doha_corniche', 'along the Doha Corniche'),
    ('tower_bridge', 'the length of Tower Bridge'),
    ('champs_elysees', 'down the Champs-Élysées'),
    ('la_rambla', 'along La Rambla'),
    ('english_channel_narrowest', 'the length of the English Channel at its narrowest'),
    ('marina_bay_waterfront_promenade', 'around Marina Bay Waterfront Promenade'),
    ('bandra_worli_sea_link', 'the length of Bandra-Worli Sea Link'),
    ('golden_gate_bridge', 'the length of the Golden Gate Bridge'),
    ('copacabana_beach', 'the length of Copacabana Beach'),
    ('bondi_to_coogee_coastal_walk', 'the distance from Bondi to Coogee'),
    ('race_5k', 'the distance of a 5K'),
    ('race_10k', 'the distance of a 10K'),
    ('race_half_marathon', 'the distance of a half marathon'),
    ('race_marathon', 'the distance of a marathon'),
    ('race_100k', 'the distance of a 100K'),

    -- Wave 2 (30 places)
    ('black_star_square_accra', 'the distance from Black Star Square to Osu'),
    ('adomi_bridge', 'the length of Adomi Bridge'),
    ('karura_forest_trail', 'along the Karura Forest Waterfall Trail'),
    ('uhuru_park_nairobi', 'around the Uhuru Park Loop'),
    ('nelson_mandela_bridge', 'the length of Nelson Mandela Bridge'),
    ('chapmans_peak_drive', 'along Chapman''s Peak Drive'),
    ('kigali_boulevard', 'along Kigali Car-Free Boulevard'),
    ('mohammed_vi_bridge', 'the length of Mohammed VI Bridge'),
    ('brooklyn_bridge', 'the length of Brooklyn Bridge'),
    ('central_park_loop', 'around the Central Park Outer Loop'),
    ('santa_monica_venice_boardwalk', 'the distance from Santa Monica to Venice Beach'),
    ('national_mall_dc', 'the length of the National Mall'),
    ('las_vegas_strip', 'the length of the Las Vegas Strip'),
    ('stanley_park_seawall', 'around the Stanley Park Seawall'),
    ('toronto_waterfront_trail', 'along the Martin Goodman Waterfront Trail'),
    ('millennium_bridge_london', 'the length of Millennium Bridge'),
    ('hyde_park_london', 'around the Hyde Park Perimeter'),
    ('charles_bridge_prague', 'the length of Charles Bridge'),
    ('vasco_da_gama_bridge', 'the length of Vasco da Gama Bridge'),
    ('oresund_bridge', 'the length of the Øresund Bridge'),
    ('wadi_hanifah_riyadh', 'along the Wadi Hanifah Trail'),
    ('jeddah_corniche', 'along the Jeddah Corniche Waterfront'),
    ('abu_dhabi_corniche', 'along the Abu Dhabi Corniche'),
    ('imperial_palace_loop_tokyo', 'around the Imperial Palace running loop'),
    ('sydney_harbour_bridge', 'the length of Sydney Harbour Bridge'),
    ('akashi_kaikyo_bridge', 'the length of Akashi Kaikyo Bridge'),
    ('great_wall_mutianyu', 'along the Great Wall at Mutianyu'),
    ('the_bund_shanghai', 'along The Bund Waterfront'),
    ('marine_drive_mumbai', 'along Marine Drive'),
    ('hk_zhuhai_macau_bridge', 'the length of the Hong Kong–Zhuhai–Macau Bridge')
) AS v(id, phrase)
WHERE d.id = v.id;
