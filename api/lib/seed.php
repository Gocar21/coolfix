<?php
declare(strict_types=1);

// Sample data for a first look at CoolFix. Dates are worked out from today,
// so the calendar always opens on a realistic week. Names, phone numbers
// (0917 555 01xx) and addresses are made up.

function seed_services(): array
{
    if ((int) val('SELECT COUNT(*) FROM services') === 0) {
        $list = [
            ['Window-type aircon cleaning', 'aircon', 800, 60, 'Filter wash, coil and blower cleaning, drain check.'],
            ['Split-type aircon cleaning', 'aircon', 1500, 90, 'Indoor and outdoor unit cleaning with pressure washer, drain line flush.'],
            ['Aircon freon recharge', 'aircon', 1800, 60, 'Leak check and refrigerant top-up. Refrigerant billed per kg.'],
            ['Aircon repair and diagnosis', 'aircon', 700, 90, 'Troubleshooting for no cooling, noise, leaks or tripping breaker. Parts billed separately.'],
            ['Split-type aircon installation', 'aircon', 5500, 240, 'Standard installation up to 3 m of copper tubing, bracket and drain.'],
            ['Window-type aircon installation', 'aircon', 2500, 120, 'Sleeve fitting, sealing and test run.'],
            ['Refrigerator check-up and diagnosis', 'refrigerator', 600, 60, 'Cooling test, thermostat and defrost check.'],
            ['Refrigerator freon recharge', 'refrigerator', 1800, 90, 'Leak test, vacuum and recharge.'],
            ['Thermostat or defrost timer replacement', 'refrigerator', 1200, 90, 'Labor only. Part billed separately.'],
            ['Compressor replacement', 'refrigerator', 4500, 180, 'Labor for compressor change, brazing, vacuum and recharge.'],
            ['Water pump repair', 'waterpump', 1500, 120, 'Seal, switch or impeller repair. Parts billed separately.'],
            ['Water pump installation', 'waterpump', 3000, 180, 'Pump mounting, plumbing connections and pressure switch setup.'],
            ['Pressure tank and switch service', 'waterpump', 900, 60, 'Tank pre-charge check and switch adjustment.'],
            ['Preventive maintenance visit', 'maintenance', 1000, 60, 'General check of aircon, refrigerator or pump with a written report.'],
            ['Quarterly maintenance plan visit', 'maintenance', 1200, 90, 'Scheduled visit for customers on a maintenance plan.'],
            ['Emergency call-out (same day)', 'urgent', 1500, 90, 'Same-day visit for breakdowns. Repair and parts billed separately.'],
        ];
        foreach ($list as [$name, $cat, $price, $mins, $desc]) {
            insert('services', ['name' => $name, 'category' => $cat, 'price' => $price, 'duration_mins' => $mins, 'description' => $desc, 'active' => 1]);
        }
    }
    return rows('SELECT * FROM services');
}

function seed_day(int $offset): string
{
    return date('Y-m-d', strtotime(($offset >= 0 ? '+' : '') . $offset . ' day'));
}

function seed_pick(array $weights): mixed
{
    $total = array_sum($weights);
    $r = mt_rand(1, $total);
    foreach ($weights as $key => $w) {
        $r -= $w;
        if ($r <= 0) {
            return $key;
        }
    }
    return array_key_first($weights);
}

/** Inserts a calendar entry that is not a customer job. */
function seed_other(string $kind, string $title, string $date, string $start, int $mins, array $extra = []): int
{
    $allDay = $kind === 'rest' ? 1 : 0;
    $id = insert('appointments', [
        'kind' => $kind,
        'title' => $title,
        'appt_date' => $date,
        'start_time' => $allDay ? '00:00:00' : $start . ':00',
        'duration_mins' => $allDay ? 1440 : $mins,
        'travel_mins' => 0,
        'all_day' => $allDay,
        'status' => 'Confirmed',
    ] + $extra);
    assign_code('appointments', $id, 'APT');
    insert('activity_log', ['entity' => 'appointment', 'entity_id' => $id, 'action' => 'created', 'detail' => 'Added to the calendar', 'created_at' => date('Y-m-d H:i:s', strtotime("$date -3 day 09:00"))]);
    return $id;
}

/**
 * Inserts a service appointment with its service request, and (optionally) job order,
 * parts, invoice and payments — the same links the app creates.
 */
function seed_service(array $o): int
{
    $c = $o['customer'];
    $eq = $o['equipment'] ?? null;
    $sv = $o['service'];
    $date = $o['date'];
    $status = $o['status'];
    $start = $o['start'];
    $mins = (int) ($o['mins'] ?? $sv['duration_mins']);
    $endMin = time_to_min($start) + $mins;
    $bookedAt = min(strtotime("$date -" . mt_rand(2, 9) . ' day 10:00'), time() - 3600);

    $apptId = insert('appointments', [
        'kind' => 'service',
        'customer_id' => $c['id'],
        'equipment_id' => $eq['id'] ?? null,
        'service_id' => $sv['id'],
        'contact_phone' => $c['phone'],
        'equipment_type' => $eq['type'] ?? '',
        'brand_model' => $eq ? trim($eq['brand'] . ' ' . $eq['model']) : '',
        'service_name' => $sv['name'],
        'category' => $o['category'] ?? $sv['category'],
        'address' => $c['address'],
        'landmark' => $c['landmark'] ?? '',
        'appt_date' => $date,
        'start_time' => $start . ':00',
        'duration_mins' => $mins,
        'travel_mins' => $o['travel'] ?? 30,
        'description' => $o['description'] ?? null,
        'status' => $status,
        'notes' => $o['notes'] ?? null,
        'repair_notes' => $o['repair_notes'] ?? null,
        'series_id' => $o['series_id'] ?? null,
        'repeat_rule' => $o['repeat_rule'] ?? null,
        'rescheduled_from' => $o['rescheduled_from'] ?? null,
        'completed_at' => $status === 'Completed' ? "$date " . min_to_time(min($endMin, 1439)) . ':00' : null,
        'created_at' => date('Y-m-d H:i:s', $bookedAt),
    ]);
    $code = assign_code('appointments', $apptId, 'APT');

    $reqId = insert('service_requests', [
        'customer_id' => $c['id'],
        'equipment_id' => $eq['id'] ?? null,
        'service_id' => $sv['id'],
        'service_name' => $sv['name'],
        'category' => $o['category'] ?? $sv['category'],
        'description' => $o['description'] ?? null,
        'priority' => ($o['category'] ?? $sv['category']) === 'urgent' ? 'Urgent' : 'Normal',
        'status' => request_status_for($status),
        'appointment_id' => $apptId,
        'requested_at' => date('Y-m-d', $bookedAt),
        'created_at' => date('Y-m-d H:i:s', $bookedAt),
    ]);
    assign_code('service_requests', $reqId, 'SR');
    update('appointments', $apptId, ['request_id' => $reqId]);
    insert('activity_log', ['entity' => 'appointment', 'entity_id' => $apptId, 'action' => 'created', 'detail' => 'Booked for ' . nice_date($date) . ' at ' . nice_time($start), 'created_at' => date('Y-m-d H:i:s', $bookedAt)]);

    if (!empty($o['rescheduled_from'])) {
        insert('activity_log', ['entity' => 'appointment', 'entity_id' => $apptId, 'action' => 'rescheduled', 'detail' => 'Moved from ' . nice_date(substr($o['rescheduled_from'], 0, 10)) . ' ' . nice_time(substr($o['rescheduled_from'], 11, 5)) . ' to ' . nice_date($date) . ' ' . nice_time($start), 'created_at' => date('Y-m-d H:i:s', time() - 5400)]);
    }

    if (empty($o['job'])) {
        return $apptId;
    }

    $jobStatus = job_status_for($status);
    $jobId = insert('job_orders', [
        'request_id' => $reqId,
        'appointment_id' => $apptId,
        'customer_id' => $c['id'],
        'equipment_id' => $eq['id'] ?? null,
        'service_id' => $sv['id'],
        'service_name' => $sv['name'],
        'status' => $jobStatus,
        'diagnosis' => $o['description'] ?? null,
        'work_done' => $o['repair_notes'] ?? null,
        'labor' => (float) $sv['price'],
        'started_at' => in_array($jobStatus, ['In Progress', 'Completed'], true) ? "$date $start:00" : null,
        'completed_at' => $jobStatus === 'Completed' ? "$date " . min_to_time(min($endMin, 1439)) . ':00' : null,
        'created_at' => date('Y-m-d H:i:s', $bookedAt),
    ]);
    $jobCode = assign_code('job_orders', $jobId, 'JO');
    update('appointments', $apptId, ['job_id' => $jobId]);

    $lines = [['description' => $sv['name'], 'qty' => 1, 'unit_price' => (float) $sv['price']]];
    foreach ($o['parts'] ?? [] as [$item, $qty]) {
        insert('job_parts', [
            'job_id' => $jobId,
            'item_id' => $item['id'] ?? null,
            'name' => $item['name'],
            'qty' => $qty,
            'unit_price' => (float) $item['price'],
        ]);
        $lines[] = ['description' => $item['name'], 'qty' => $qty, 'unit_price' => (float) $item['price']];
    }

    if (empty($o['invoice'])) {
        return $apptId;
    }
    $invId = insert('invoices', [
        'customer_id' => $c['id'],
        'job_id' => $jobId,
        'invoice_date' => $date,
        'due_date' => date('Y-m-d', strtotime("$date +7 day")),
        'discount' => 0,
        'notes' => 'Thank you for your business!',
        'created_at' => "$date 17:30:00",
    ]);
    assign_code('invoices', $invId, 'INV');
    $total = 0.0;
    foreach ($lines as $i => $l) {
        insert('invoice_items', ['invoice_id' => $invId, 'sort' => $i] + $l);
        $total += $l['qty'] * $l['unit_price'];
    }

    $paid = $o['invoice']['paid'];
    if ($paid > 0) {
        $amount = round($total * $paid, -1);
        $amount = min($amount, $total);
        $payDate = $o['invoice']['pay_date'] ?? $date;
        $pid = insert('payments', [
            'invoice_id' => $invId,
            'pay_date' => $payDate,
            'amount' => $amount,
            'method' => $o['invoice']['method'] ?? 'Cash',
            'reference' => ($o['invoice']['method'] ?? 'Cash') === 'Cash' ? '' : strtoupper(substr(md5((string) $invId), 0, 10)),
            'created_at' => "$payDate 18:00:00",
        ]);
        assign_code('payments', $pid, 'PAY');
    }
    insert('activity_log', ['entity' => 'job', 'entity_id' => $jobId, 'action' => 'created', 'detail' => "Created from appointment $code", 'created_at' => date('Y-m-d H:i:s', $bookedAt)]);
    return $apptId;
}

function seed_sample_data(): void
{
    mt_srand(20261202);
    $services = [];
    foreach (seed_services() as $s) {
        $services[$s['name']] = $s;
    }
    save_settings([
        'business_phone' => '0917 555 0100',
        'business_email' => 'hello@coolfix.example',
        'business_address' => 'Marikina City, Metro Manila',
    ]);

    // Customers ---------------------------------------------------------------
    $customerRows = [
        ['Maria Santos', '0917 555 0142', 'maria.santos@example.com', '14 Sampaguita St., Brgy. Malanday, Marikina City', 'Prefers morning visits. Has a dog; call before entering the gate.', 'Green gate across Malanday Elementary School'],
        ['Jose Reyes', '0918 555 0177', '', '22 Gen. Luna Ave., Brgy. San Roque, Antipolo City', '', 'Beside Reyes Sari-sari Store, 2nd house from the corner'],
        ['Ana Villanueva', '0927 555 0106', 'ana.v@example.com', 'Unit 5B Palm Residences, Katipunan Ave., Quezon City', 'Condo: register at the lobby, park at the visitor slot B2.', 'Tower B, near the Katipunan LRT-2 station'],
        ['Roberto Cruz', '0905 555 0123', '', '8 Mabini St., Brgy. Sto. Niño, Marikina City', '', 'Behind Sto. Niño Chapel, white house with a mango tree'],
        ['Liza Mendoza', '0919 555 0188', 'liza.mendoza@example.com', '31 Acacia Lane, Brgy. Dela Paz, Pasig City', '', 'End of Acacia Lane, brown gate with a basketball ring'],
        ['Garcia Bakery (Daniel Garcia)', '0917 555 0164', 'orders@garciabakery.example', '102 J.P. Rizal St., Brgy. Concepcion Uno, Marikina City', 'Business customer. Chiller and two aircons. Pays by bank transfer.', 'Corner of J.P. Rizal and Bayan-Bayanan Ave., yellow signboard'],
        ['Teresa Aquino', '0998 555 0131', '', '5 Rosal St., Brgy. Cupang, Antipolo City', '', 'Near Cupang Barangay Hall, blue gate'],
        ['Mark Bautista', '0916 555 0119', 'mark.b@example.com', '77 Kalayaan Ave., Brgy. Pinyahan, Quezon City', '', 'Across 7-Eleven Kalayaan, 3-storey townhouse'],
        ['Grace Ramos', '0920 555 0150', '', '19 Bonifacio St., Brgy. Tañong, Marikina City', '', 'Near Tañong Bridge, pink house'],
        ['Ernesto Navarro', '0939 555 0172', '', '3 Mahogany St., Brgy. San Isidro, Cainta, Rizal', 'Deep well pump at the back of the house.', 'Inside San Isidro Village, ask the guard for the Navarro house'],
        ['Lim Dental Clinic (Dra. Carmela Lim)', '0917 555 0195', 'clinic@limdental.example', '2F Lim Bldg., Shoe Ave., Brgy. Sta. Elena, Marikina City', 'On the quarterly maintenance plan. Visit before 1 pm, clinic opens at 2 pm.', '2nd floor above Mercury Drug Shoe Ave.'],
        ['Paolo Dizon', '0908 555 0137', '', '41 Ilang-Ilang St., Brgy. Parang, Marikina City', '', 'Beside Parang covered court, black gate'],
        ['Rowena Castillo', '0947 555 0128', 'rowena.c@example.com', '12 Molave St., Brgy. Santolan, Pasig City', '', 'Behind Santolan Town Plaza, green apartment unit 3'],
        ['Felipe Torres', '0915 555 0183', '', '66 Sumulong Hwy., Brgy. Mambugan, Antipolo City', '', 'Along Sumulong Hwy., beside a vulcanizing shop'],
    ];
    $C = [];
    foreach ($customerRows as [$name, $phone, $email, $address, $notes, $landmark]) {
        $id = insert('customers', ['name' => $name, 'phone' => $phone, 'email' => $email, 'address' => $address, 'landmark' => $landmark, 'notes' => $notes ?: null, 'created_at' => seed_day(-mt_rand(170, 400)) . ' 10:00:00']);
        assign_code('customers', $id, 'CUS');
        $C[] = ['id' => $id, 'name' => $name, 'phone' => $phone, 'address' => $address, 'landmark' => $landmark];
    }

    // Equipment: [customer index, type, brand, model, serial, capacity, location, maintenance months, installed days ago]
    $equipmentRows = [
        [0, 'aircon', 'Daikin', 'FTKC25 Split', 'DK25-88213', '1.0 HP', 'Master bedroom', 6, 900],
        [0, 'refrigerator', 'Samsung', 'RT29 Two-door', 'SR29-11873', '10 cu. ft.', 'Kitchen', 12, 1400],
        [1, 'waterpump', 'Pedrollo', 'PKm60 Booster', 'PD60-55120', '0.5 HP', 'Garage', 6, 700],
        [1, 'aircon', 'Koppel', 'KWR-10 Window', 'KP10-30219', '1.0 HP', 'Living room', 6, 1100],
        [2, 'aircon', 'LG', 'Dual Inverter S3-Q12 Split', 'LG12-77402', '1.5 HP', 'Living room', 6, 0],
        [3, 'aircon', 'Carrier', 'Optima Window', 'CR10-21456', '1.0 HP', 'Bedroom', 6, 1600],
        [3, 'waterpump', 'Wilo', 'PB-201EA', 'WL201-6631', '0.27 HP', 'Laundry area', 6, 800],
        [4, 'aircon', 'Panasonic', 'CS-PU9 Split', 'PN9-40021', '1.0 HP', 'Home office', 6, 500],
        [4, 'refrigerator', 'LG', 'GN-B222 Two-door', 'LGR-90127', '8 cu. ft.', 'Kitchen', 12, 1200],
        [5, 'refrigerator', 'Fujidenzo', 'SUC-1000 Upright chiller', 'FJ1000-2231', '28 cu. ft.', 'Store front', 3, 1000],
        [5, 'aircon', 'Carrier', 'XPower Split', 'CRX-55190', '2.0 HP', 'Store front', 3, 1000],
        [5, 'aircon', 'Kolin', 'KAG-100 Window', 'KL100-88310', '1.0 HP', 'Baking area', 3, 1300],
        [6, 'aircon', 'Samsung', 'AR12 Split', 'SM12-40876', '1.5 HP', 'Master bedroom', 3, 600],
        [7, 'refrigerator', 'Condura', 'CTD-700 Two-door', 'CD700-12098', '7 cu. ft.', 'Kitchen', 12, 1500],
        [7, 'aircon', 'Kolin', 'KAG-75 Window', 'KL75-33401', '0.75 HP', 'Bedroom', 6, 1000],
        [8, 'aircon', 'Daikin', 'FTKQ35 Split', 'DK35-50912', '1.5 HP', 'Living room', 6, 400],
        [9, 'waterpump', 'Grundfos', 'JP Basic 4', 'GF4-88123', '1.0 HP', 'Deep well, backyard', 6, 1500],
        [10, 'aircon', 'Daikin', 'FTKC35 Split', 'DK35-60231', '1.5 HP', 'Treatment room 1', 3, 800],
        [10, 'aircon', 'Daikin', 'FTKC35 Split', 'DK35-60232', '1.5 HP', 'Treatment room 2', 3, 800],
        [10, 'refrigerator', 'Sharp', 'SJ-FTS Medicine ref', 'SH-FTS-4411', '5 cu. ft.', 'Lab', 6, 900],
        [11, 'aircon', 'Kolin', 'KAG-100 Window', 'KL100-71230', '1.0 HP', 'Bedroom', 6, 1200],
        [12, 'aircon', 'Koppel', 'KSM-12 Split', 'KP12-22007', '1.5 HP', 'Bedroom', 6, 1300],
        [13, 'waterpump', 'Shimge', 'JET-100 Jet pump', 'SG100-4012', '1.0 HP', 'Garage', 6, 1800],
    ];
    $E = [];
    $byCustomer = [];
    foreach ($equipmentRows as [$ci, $type, $brand, $model, $serial, $cap, $loc, $months, $ago]) {
        $row = [
            'customer_id' => $C[$ci]['id'], 'type' => $type, 'brand' => $brand, 'model' => $model, 'serial_no' => $serial,
            'capacity' => $cap, 'location' => $loc, 'maintenance_months' => $months, 'install_date' => seed_day(-$ago),
        ];
        $id = insert('equipment', $row);
        assign_code('equipment', $id, 'EQ');
        $row['id'] = $id;
        $row['ci'] = $ci;
        $E[] = $row;
        $byCustomer[$ci][] = $row;
    }

    // Inventory ---------------------------------------------------------------
    $inv = [
        ['REF-R32', 'R32 refrigerant', 'Refrigerant', 'kg', 6, 3, 480, 650, 'Cubao Refrigeration Supply'],
        ['REF-R410A', 'R410A refrigerant', 'Refrigerant', 'kg', 2, 3, 520, 700, 'Cubao Refrigeration Supply'],
        ['REF-R134A', 'R134a refrigerant', 'Refrigerant', 'kg', 4, 2, 450, 650, 'Cubao Refrigeration Supply'],
        ['CAP-35', 'Run capacitor 35 µF', 'Electrical', 'pc', 8, 4, 220, 450, 'Marikina Electrical Center'],
        ['CAP-45', 'Run capacitor 45 µF', 'Electrical', 'pc', 3, 4, 250, 500, 'Marikina Electrical Center'],
        ['RELAY-01', 'Compressor start relay', 'Electrical', 'pc', 6, 3, 180, 380, 'Marikina Electrical Center'],
        ['FAN-MTR', 'Indoor fan motor (universal)', 'Motors', 'pc', 2, 1, 1400, 2200, 'Cubao Refrigeration Supply'],
        ['THERM-01', 'Refrigerator thermostat', 'Refrigerator parts', 'pc', 5, 2, 420, 850, 'Cubao Refrigeration Supply'],
        ['DEF-TMR', 'Defrost timer', 'Refrigerator parts', 'pc', 1, 2, 320, 650, 'Cubao Refrigeration Supply'],
        ['PSW-01', 'Pressure switch (pump)', 'Pump parts', 'pc', 4, 2, 280, 550, 'Antipolo Pump Center'],
        ['SEAL-KIT', 'Mechanical seal kit (pump)', 'Pump parts', 'set', 5, 2, 190, 380, 'Antipolo Pump Center'],
        ['CHK-VLV', 'Check valve 1 inch', 'Pump parts', 'pc', 1, 2, 260, 520, 'Antipolo Pump Center'],
        ['PVC-SET', 'PVC fittings set (pump install)', 'Pump parts', 'set', 6, 3, 220, 450, 'Marikina Hardware'],
        ['CU-TUBE', 'Copper tube set 1/4 + 3/8 inch', 'Installation', 'm', 24, 10, 260, 380, 'Cubao Refrigeration Supply'],
        ['INS-TAPE', 'Insulation tape', 'Installation', 'roll', 15, 6, 45, 90, 'Marikina Hardware'],
        ['DRAIN-H', 'Drain hose', 'Installation', 'm', 30, 10, 25, 50, 'Marikina Hardware'],
        ['BRKT-01', 'Outdoor unit bracket set', 'Installation', 'set', 3, 2, 650, 1100, 'Marikina Hardware'],
    ];
    $I = [];
    foreach ($inv as [$sku, $name, $cat, $unit, $qty, $reorder, $cost, $price, $supplier]) {
        $id = insert('inventory', ['sku' => $sku, 'name' => $name, 'category' => $cat, 'unit' => $unit, 'qty' => $qty, 'reorder_level' => $reorder, 'cost' => $cost, 'price' => $price, 'supplier' => $supplier]);
        insert('stock_movements', ['item_id' => $id, 'delta' => $qty, 'reason' => 'Stock count', 'created_at' => seed_day(-20) . ' 08:00:00']);
        $I[$sku] = ['id' => $id, 'name' => $name, 'price' => $price];
    }

    $partsFor = function (string $service, ?array $eq) use ($I): array {
        switch ($service) {
            case 'Aircon freon recharge':
                return [[mt_rand(0, 1) ? $I['REF-R32'] : $I['REF-R410A'], 1]];
            case 'Refrigerator freon recharge':
                return [[$I['REF-R134A'], 0.5]];
            case 'Aircon repair and diagnosis':
            case 'Emergency call-out (same day)':
                $r = mt_rand(1, 10);
                return $r <= 5 ? [[$I['CAP-35'], 1]] : ($r === 6 ? [[$I['FAN-MTR'], 1]] : []);
            case 'Thermostat or defrost timer replacement':
                return [[mt_rand(0, 1) ? $I['THERM-01'] : $I['DEF-TMR'], 1]];
            case 'Compressor replacement':
                return [[['id' => null, 'name' => 'Compressor unit (special order)', 'price' => 6500], 1], [$I['RELAY-01'], 1], [$I['REF-R134A'], 0.5]];
            case 'Water pump repair':
                return [[mt_rand(0, 1) ? $I['PSW-01'] : $I['SEAL-KIT'], 1]];
            case 'Water pump installation':
                return [[$I['PVC-SET'], 1], [$I['CHK-VLV'], 1]];
            case 'Split-type aircon installation':
                return [[$I['CU-TUBE'], 3], [$I['INS-TAPE'], 2], [$I['DRAIN-H'], 3], [$I['BRKT-01'], 1]];
            default:
                return [];
        }
    };

    // Services that fit each equipment type, with how often they happen.
    $menu = [
        'aircon' => ['Split-type aircon cleaning' => 30, 'Window-type aircon cleaning' => 18, 'Aircon freon recharge' => 10, 'Aircon repair and diagnosis' => 10, 'Split-type aircon installation' => 3, 'Preventive maintenance visit' => 5, 'Emergency call-out (same day)' => 3],
        'refrigerator' => ['Refrigerator check-up and diagnosis' => 8, 'Refrigerator freon recharge' => 5, 'Thermostat or defrost timer replacement' => 5, 'Compressor replacement' => 2, 'Emergency call-out (same day)' => 1],
        'waterpump' => ['Water pump repair' => 8, 'Pressure tank and switch service' => 6, 'Water pump installation' => 2, 'Preventive maintenance visit' => 2],
    ];
    $typeWeights = ['aircon' => 70, 'refrigerator' => 16, 'waterpump' => 14];

    // Customers kept out of the random schedule so their reminders stay meaningful.
    $reserved = [2, 6, 9, 12, 13];
    $pickJob = function () use ($menu, $typeWeights, $E, $reserved, $services): array {
        $type = seed_pick($typeWeights);
        $pool = array_values(array_filter($E, fn ($e) => $e['type'] === $type && !in_array($e['ci'], $reserved, true)));
        $eq = $pool[mt_rand(0, count($pool) - 1)];
        $name = seed_pick($menu[$type]);
        if ($type === 'aircon' && str_contains($eq['model'], 'Window') && str_starts_with($name, 'Split-type')) {
            $name = 'Window-type aircon cleaning';
        }
        if ($type === 'aircon' && !str_contains($eq['model'], 'Window') && $name === 'Window-type aircon cleaning') {
            $name = 'Split-type aircon cleaning';
        }
        return [$eq, $services[$name]];
    };

    $notes = [
        'Split-type aircon cleaning' => ['Cleaned filters, evaporator coil and blower wheel. Flushed drain line. Grille temperature 12 °C.', 'Washed indoor and outdoor units. Outdoor coil was very dusty. Cooling normal after cleaning.'],
        'Window-type aircon cleaning' => ['Pulled out the unit, washed coils and fan. Replaced the foam seal. Running cold.', 'Full cleaning done. Advised customer to wash the filter every two weeks.'],
        'Aircon freon recharge' => ['Found a small leak at the flare nut, re-flared and tightened. Recharged to spec.', 'Pressure was low. Leak test passed, recharged and tested for 20 minutes.'],
        'Aircon repair and diagnosis' => ['Run capacitor was swollen. Replaced it, compressor starts normally now.', 'Fan motor bearing worn out, replaced the motor. No more noise.'],
        'Refrigerator check-up and diagnosis' => ['Door gasket loose at the bottom. Re-seated it and cleaned the condenser coil.', 'Thermostat was set too warm. Adjusted and checked cooling after 30 minutes.'],
        'Refrigerator freon recharge' => ['Pinhole leak on the drier joint, brazed and recharged.', 'Recharged R134a. Freezer reached -15 °C during the test.'],
        'Thermostat or defrost timer replacement' => ['Replaced the defrost timer. Ice build-up cleared.', 'Thermostat contacts stuck, replaced with a new one.'],
        'Compressor replacement' => ['Compressor was seized. Replaced compressor and start relay, vacuumed and recharged.'],
        'Water pump repair' => ['Pressure switch contacts burned, replaced the switch.', 'Leaking at the shaft. Replaced the mechanical seal.'],
        'Pressure tank and switch service' => ['Tank pre-charge was low, set to 20 psi. Adjusted cut-in and cut-out.', 'Cleaned the switch contacts and adjusted pressure settings.'],
        'Water pump installation' => ['Installed the pump with new check valve and fittings. Tested pressure on all floors.'],
        'Split-type aircon installation' => ['Installed indoor and outdoor units, 3 m copper run, bracket and drain. Test run OK.'],
        'Preventive maintenance visit' => ['General check done. All units running normally. Wrote the report for the customer.'],
        'Emergency call-out (same day)' => ['Breaker tripping because of a shorted capacitor. Replaced and tested.', 'Unit stopped cooling overnight. Reset the overload and replaced the capacitor.'],
    ];
    $methods = ['Cash' => 50, 'GCash' => 34, 'Maya' => 6, 'Bank transfer' => 10];

    // History: about five months of finished work ------------------------------
    $slots = ['08:30', '11:00', '13:30', '16:00'];
    for ($d = -150; $d <= -2; $d++) {
        $date = seed_day($d);
        if ((int) date('w', strtotime($date)) === 0) {
            continue;
        }
        $n = (int) seed_pick([0 => 14, 1 => 40, 2 => 36, 3 => 10]);
        $used = [];
        for ($k = 0; $k < $n; $k++) {
            [$eq, $sv] = $pickJob();
            $long = (int) $sv['duration_mins'] > 120;
            $slotIdx = $long ? 0 : mt_rand(0, 3);
            if ($long && $used) {
                continue;
            }
            if (in_array($slotIdx, $used, true) || ($slotIdx === 3 && (int) $sv['duration_mins'] > 60)) {
                continue;
            }
            if ($long) {
                $used = [0, 1];
            } else {
                $used[] = $slotIdx;
            }
            $status = mt_rand(1, 100) <= 5 ? 'Cancelled' : 'Completed';
            $customer = $C[$eq['ci']];
            $paidShare = $d < -20 ? (mt_rand(1, 100) <= 96 ? 1 : 0.5) : (mt_rand(1, 100) <= 70 ? 1 : (mt_rand(0, 1) ? 0.5 : 0));
            $payLag = $paidShare === 1 && mt_rand(1, 4) === 1 ? mt_rand(1, 5) : 0;
            seed_service([
                'customer' => $customer,
                'equipment' => $eq,
                'service' => $sv,
                'date' => $date,
                'start' => $slots[$slotIdx],
                'status' => $status,
                'description' => $sv['category'] === 'urgent' ? 'Customer called: unit stopped working.' : null,
                'repair_notes' => $status === 'Completed' && isset($notes[$sv['name']]) ? $notes[$sv['name']][mt_rand(0, count($notes[$sv['name']]) - 1)] : null,
                'notes' => $status === 'Cancelled' ? 'Customer cancelled by text the night before.' : null,
                'job' => $status === 'Completed',
                'parts' => $status === 'Completed' ? $partsFor($sv['name'], $eq) : [],
                'invoice' => $status === 'Completed' ? ['paid' => $paidShare, 'method' => seed_pick($methods), 'pay_date' => seed_day(min(-1, $d + $payLag))] : null,
            ]);
        }
    }

    // Warranties for installations and compressor jobs
    foreach (rows("SELECT j.*, a.appt_date FROM job_orders j JOIN appointments a ON a.id = j.appointment_id
                    WHERE j.status = 'Completed' AND j.service_name IN ('Split-type aircon installation','Water pump installation','Compressor replacement')") as $j) {
        $months = $j['service_name'] === 'Compressor replacement' ? 6 : 12;
        $wid = insert('warranties', [
            'customer_id' => $j['customer_id'], 'equipment_id' => $j['equipment_id'], 'job_id' => $j['id'],
            'coverage' => $j['service_name'] === 'Compressor replacement' ? 'Compressor (parts) and labor' : 'Installation workmanship, parts and labor',
            'start_date' => $j['appt_date'], 'end_date' => date('Y-m-d', strtotime($j['appt_date'] . " +$months month")),
        ]);
        assign_code('warranties', $wid, 'WR');
    }
    $wid = insert('warranties', [
        'customer_id' => $C[9]['id'], 'equipment_id' => $E[16]['id'], 'coverage' => 'Pump installation, parts and labor',
        'start_date' => date('Y-m-d', strtotime('-11 month -20 day')), 'end_date' => date('Y-m-d', strtotime('+10 day')),
        'notes' => 'Installed before the move to CoolFix records.',
    ]);
    assign_code('warranties', $wid, 'WR');

    // Yesterday: one job not marked done yet (shows up as overdue) ---------------
    seed_service([
        'customer' => $C[11], 'equipment' => $E[20], 'service' => $services['Aircon repair and diagnosis'],
        'date' => seed_day(-1), 'start' => '15:00', 'status' => 'Confirmed',
        'description' => 'Window aircon blowing warm air, compressor clicks then stops.',
    ]);
    seed_service([
        'customer' => $C[3], 'equipment' => $E[6], 'service' => $services['Pressure tank and switch service'],
        'date' => seed_day(-1), 'start' => '09:00', 'status' => 'Completed',
        'repair_notes' => 'Adjusted the pressure switch and recharged the tank to 20 psi.',
        'job' => true, 'invoice' => ['paid' => 0, 'method' => 'Cash'],
    ]);

    // Today ---------------------------------------------------------------------
    seed_service([
        'customer' => $C[0], 'equipment' => $E[0], 'service' => $services['Split-type aircon cleaning'],
        'date' => seed_day(0), 'start' => '08:00', 'status' => 'Completed', 'travel' => 30,
        'repair_notes' => 'Cleaned filters, coil and blower; drain line flushed. Grille temperature 12 °C.',
        'job' => true, 'invoice' => ['paid' => 1, 'method' => 'GCash', 'pay_date' => seed_day(0)],
    ]);
    seed_service([
        'customer' => $C[5], 'equipment' => $E[9], 'service' => $services['Refrigerator check-up and diagnosis'],
        'date' => seed_day(0), 'start' => '10:00', 'status' => 'In Progress', 'travel' => 30,
        'description' => 'Display chiller not reaching temperature. Compressor cycles on and off often.',
        'notes' => 'Bring the clamp meter and spare start relay.',
        'job' => true,
    ]);
    seed_service([
        'customer' => $C[2], 'equipment' => $E[4], 'service' => $services['Split-type aircon installation'],
        'date' => seed_day(0), 'start' => '13:00', 'status' => 'Confirmed', 'travel' => 30,
        'description' => 'New 1.5 HP LG inverter. Customer bought the unit; install in the living room, outdoor unit on the balcony.',
        'notes' => 'Condo: register at the lobby. Visitor parking B2.',
        'job' => true,
    ]);
    seed_other('personal', 'Daughter\'s school program', seed_day(0), '18:30', 120, ['address' => 'Marikina Elementary School', 'notes' => 'Leave by 6:00 pm.']);

    // Tomorrow ------------------------------------------------------------------
    seed_service([
        'customer' => $C[1], 'equipment' => $E[2], 'service' => $services['Water pump repair'],
        'date' => seed_day(1), 'start' => '09:00', 'status' => 'Pending',
        'description' => 'Pump runs but water pressure upstairs is weak.',
    ]);
    $series = uuid();
    foreach ([0, 3, 6, 9] as $i => $m) {
        $date = date('Y-m-d', strtotime(seed_day(1) . " +$m month"));
        seed_service([
            'customer' => $C[10], 'equipment' => $E[17], 'service' => $services['Quarterly maintenance plan visit'],
            'date' => $date, 'start' => '11:30', 'status' => $i === 0 ? 'Confirmed' : 'Pending', 'travel' => 30,
            'description' => 'Quarterly plan: both treatment room aircons and the lab refrigerator.',
            'series_id' => $series, 'repeat_rule' => 'quarterly',
        ]);
    }
    seed_service([
        'customer' => $C[7], 'equipment' => $E[13], 'service' => $services['Refrigerator freon recharge'],
        'date' => seed_day(1), 'start' => '14:30', 'status' => 'Rescheduled', 'travel' => 30,
        'description' => 'Freezer not cold, ref section warm.',
        'rescheduled_from' => seed_day(0) . ' 15:30',
    ]);

    // Fixed personal time, blocks, rest days and emergency slots ----------------
    $firstSat = (int) date('w', strtotime(seed_day(1))) === 6 ? 1 : (6 - (int) date('w') + 7) % 7;
    $firstSat = $firstSat === 0 ? 7 : $firstSat;
    $em = uuid();
    for ($i = 0; $i < 4; $i++) {
        seed_other('emergency', 'Emergency slot', seed_day($firstSat + 7 * $i), '13:00', 120, ['series_id' => $em, 'repeat_rule' => 'weekly', 'notes' => 'Kept free for same-day breakdown calls.']);
    }
    $toFri = (5 - (int) date('w') + 7) % 7;
    $toFri = $toFri < 2 ? $toFri + 7 : $toFri;
    seed_other('block', 'Parts run at the Cubao supplier', seed_day($toFri), '13:00', 240, ['notes' => 'Restock R410A, 45 µF capacitors, defrost timers and check valves.']);
    seed_other('personal', 'Dentist appointment', seed_day(5), '16:00', 60, ['address' => 'Lim Dental Clinic, Shoe Ave.']);
    $rest = uuid();
    foreach ([16, 17] as $o) {
        seed_other('rest', 'Family trip to Batangas', seed_day($o), '00:00', 1440, ['series_id' => $rest, 'repeat_rule' => 'daily']);
    }

    // Upcoming bookings for the next three weeks --------------------------------
    for ($d = 2; $d <= 21; $d++) {
        $date = seed_day($d);
        if ((int) date('w', strtotime($date)) === 0) {
            continue;
        }
        $n = (int) seed_pick([0 => 15, 1 => 45, 2 => 40]);
        for ($k = 0; $k < $n; $k++) {
            [$eq, $sv] = $pickJob();
            if ($sv['category'] === 'urgent') {
                $sv = $services['Preventive maintenance visit'];
            }
            foreach ($slots as $start) {
                if ((int) $sv['duration_mins'] > 120 && $start !== '08:30') {
                    continue;
                }
                $candidate = [
                    'kind' => 'service', 'category' => $sv['category'], 'appt_date' => $date, 'start_time' => "$start:00",
                    'duration_mins' => $sv['duration_mins'], 'travel_mins' => 30, 'all_day' => 0, 'status' => 'Pending',
                ];
                if (time_to_min($start) + (int) $sv['duration_mins'] > 17 * 60 || find_conflicts($candidate)) {
                    continue;
                }
                seed_service([
                    'customer' => $C[$eq['ci']], 'equipment' => $eq, 'service' => $sv, 'date' => $date, 'start' => $start,
                    'status' => $d <= 4 ? (mt_rand(1, 10) <= 6 ? 'Confirmed' : 'Pending') : (mt_rand(0, 1) ? 'Confirmed' : 'Pending'),
                    'job' => (int) $sv['duration_mins'] > 120,
                ]);
                break;
            }
        }
    }

    // Requests waiting to be scheduled ------------------------------------------
    $pending = [
        [12, 21, 'Aircon repair and diagnosis', 'Aircon trips the breaker after about 10 minutes.', 'Urgent', -1],
        [13, 22, 'Water pump installation', 'Wants to replace the old jet pump with a booster pump. Asked for a quotation first.', 'Normal', -3],
        [6, 12, 'Preventive maintenance visit', 'Bedroom aircon has a burning smell when first switched on.', 'Normal', -2],
    ];
    foreach ($pending as [$ci, $ei, $svName, $desc, $prio, $ago]) {
        $sv = $services[$svName];
        $rid = insert('service_requests', [
            'customer_id' => $C[$ci]['id'], 'equipment_id' => $E[$ei]['id'], 'service_id' => $sv['id'], 'service_name' => $sv['name'],
            'category' => $prio === 'Urgent' ? 'urgent' : $sv['category'], 'description' => $desc, 'priority' => $prio,
            'status' => 'Pending', 'requested_at' => seed_day($ago), 'created_at' => seed_day($ago) . ' 09:15:00',
        ]);
        assign_code('service_requests', $rid, 'SR');
    }

    // Quotations ----------------------------------------------------------------
    $qid = insert('quotations', ['customer_id' => $C[13]['id'], 'quote_date' => seed_day(-2), 'valid_until' => seed_day(12), 'status' => 'Sent', 'notes' => 'Price includes labor and fittings. Pump unit supplied by CoolFix.']);
    assign_code('quotations', $qid, 'QT');
    foreach ([['Booster pump 1 HP with pressure tank', 1, 12500], ['Water pump installation', 1, 3000], ['PVC fittings set (pump install)', 1, 450], ['Check valve 1 inch', 2, 520]] as $i => [$desc, $qty, $price]) {
        insert('quotation_items', ['quotation_id' => $qid, 'description' => $desc, 'qty' => $qty, 'unit_price' => $price, 'sort' => $i]);
    }
    $qid = insert('quotations', ['customer_id' => $C[12]['id'], 'quote_date' => seed_day(-1), 'valid_until' => seed_day(13), 'status' => 'Draft', 'discount' => 200]);
    assign_code('quotations', $qid, 'QT');
    foreach ([['Aircon repair and diagnosis', 1, 700], ['Run capacitor 45 µF', 1, 500], ['Indoor fan motor (universal)', 1, 2200]] as $i => [$desc, $qty, $price]) {
        insert('quotation_items', ['quotation_id' => $qid, 'description' => $desc, 'qty' => $qty, 'unit_price' => $price, 'sort' => $i]);
    }

    // Expenses ------------------------------------------------------------------
    for ($d = -150; $d <= 0; $d++) {
        $date = seed_day($d);
        $dow = (int) date('w', strtotime($date));
        if ($dow === 1) {
            insert('expenses', ['exp_date' => $date, 'category' => 'Fuel and transport', 'description' => 'Gasoline for the service van', 'vendor' => mt_rand(0, 1) ? 'Petron Marcos Hwy' : 'Shell Sumulong', 'amount' => mt_rand(10, 16) * 100]);
        }
        if ((int) date('j', strtotime($date)) === 5) {
            insert('expenses', ['exp_date' => $date, 'category' => 'Phone and internet', 'description' => 'Postpaid plan (calls and data)', 'vendor' => 'Globe', 'amount' => 1299]);
            insert('expenses', ['exp_date' => $date, 'category' => 'Parts and supplies', 'description' => 'Monthly restock: refrigerant and capacitors', 'vendor' => 'Cubao Refrigeration Supply', 'amount' => mt_rand(35, 75) * 100]);
        }
        if ((int) date('j', strtotime($date)) === 20) {
            insert('expenses', ['exp_date' => $date, 'category' => 'Parts and supplies', 'description' => 'Installation materials (copper tube, tape, hose)', 'vendor' => 'Marikina Hardware', 'amount' => mt_rand(15, 40) * 100]);
        }
    }
    insert('expenses', ['exp_date' => seed_day(-96), 'category' => 'Tools and equipment', 'description' => 'Digital manifold gauge set', 'vendor' => 'Cubao Refrigeration Supply', 'amount' => 6800]);
    insert('expenses', ['exp_date' => seed_day(-61), 'category' => 'Vehicle maintenance', 'description' => 'Van change oil and brake pads', 'vendor' => 'Marikina Auto Care', 'amount' => 4200]);
    insert('expenses', ['exp_date' => seed_day(-33), 'category' => 'Tools and equipment', 'description' => 'Vacuum pump repair kit', 'vendor' => 'Cubao Refrigeration Supply', 'amount' => 1850]);
    insert('expenses', ['exp_date' => seed_day(-12), 'category' => 'Permits and fees', 'description' => 'Barangay business clearance renewal', 'vendor' => 'Brgy. Concepcion Uno', 'amount' => 500]);

    // Equipment service dates follow the finished jobs; two units are kept due for maintenance.
    q("UPDATE equipment e SET last_service_date = (SELECT MAX(a.appt_date) FROM appointments a WHERE a.equipment_id = e.id AND a.status = 'Completed')");
    // Units with no visit in the sample history were last serviced partway through their interval.
    foreach (rows('SELECT id, maintenance_months FROM equipment WHERE last_service_date IS NULL AND maintenance_months IS NOT NULL AND install_date < ?', [seed_day(-30)]) as $eq) {
        $daysAgo = (int) $eq['maintenance_months'] * 15 + ((int) $eq['id'] % 7) * 3;
        q('UPDATE equipment SET last_service_date = ? WHERE id = ?', [seed_day(-$daysAgo), $eq['id']]);
    }
    q('UPDATE equipment SET last_service_date = ? WHERE id = ?', [date('Y-m-d', strtotime('-3 month +6 day')), $E[12]['id']]);
    q('UPDATE equipment SET last_service_date = ? WHERE id = ?', [date('Y-m-d', strtotime('-6 month -9 day')), $E[16]['id']]);
    q('UPDATE equipment SET last_service_date = ? WHERE id = ?', [date('Y-m-d', strtotime('-7 month')), $E[22]['id']]);
}
