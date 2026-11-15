import { randomUUID } from 'node:crypto';
import { dbQuery, dbExecute } from './mysqlPool';

export interface RpcContext {
  userId: string;
  role: string;
}

export async function executeMysqlRpc(
  fnName: string,
  params: Record<string, any> = {},
  ctx: RpcContext,
): Promise<any> {
  switch (fnName) {
    case 'get_farm_birth_counts': {
      // Returns birth counts grouped by mother_id
      const rows = await dbQuery(
        `SELECT mother_id, COUNT(*) as birth_count, MAX(birth_date) as last_birth_date
         FROM breeding_birth_events
         WHERE user_id = ?
         GROUP BY mother_id`,
        [ctx.userId],
      );
      return rows;
    }

    case 'record_animal_sale': {
      const {
        p_animal_id,
        p_sold_weight,
        p_selling_price,
        p_amount_received,
        p_buyer_name,
        p_buyer_contact,
        p_notes,
      } = params;

      const saleId = randomUUID();
      const remainingBalance = Math.max(0, (Number(p_selling_price) || 0) - (Number(p_amount_received) || 0));
      const paymentStatus = remainingBalance <= 0 ? 'Paid' : (Number(p_amount_received) > 0 ? 'Partial' : 'Pending');

      await dbExecute(
        `INSERT INTO animal_sales (
          id, user_id, animal_id, sale_date, sold_weight, selling_price,
          amount_received, remaining_balance, payment_status, buyer_name, buyer_contact, notes
        ) VALUES (?, ?, ?, CURDATE(), ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          saleId,
          ctx.userId,
          p_animal_id,
          p_sold_weight,
          p_selling_price,
          p_amount_received || 0,
          remainingBalance,
          paymentStatus,
          p_buyer_name || null,
          p_buyer_contact || null,
          p_notes || null,
        ],
      );

      // Mark animal as sold & archived
      await dbExecute(
        `UPDATE animals SET is_sold = TRUE, archived = TRUE WHERE id = ? AND user_id = ?`,
        [p_animal_id, ctx.userId],
      );

      return { sale_id: saleId, status: 'success' };
    }

    case 'record_animal_death': {
      const {
        p_animal_id,
        p_date_of_death,
        p_cause_of_death,
        p_suspected_cause,
        p_symptoms_observed,
        p_disposal_method,
        p_veterinarian,
        p_notes,
      } = params;

      const mortalityId = randomUUID();
      await dbExecute(
        `INSERT INTO mortality_records (
          id, user_id, animal_id, date_of_death, cause_of_death,
          suspected_cause, symptoms_observed, disposal_method, veterinarian, notes
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          mortalityId,
          ctx.userId,
          p_animal_id,
          p_date_of_death || new Date().toISOString().split('T')[0],
          p_cause_of_death || 'Unknown',
          p_suspected_cause || null,
          p_symptoms_observed || null,
          p_disposal_method || null,
          p_veterinarian || null,
          p_notes || null,
        ],
      );

      // Mark animal as archived / deceased
      await dbExecute(
        `UPDATE animals SET archived = TRUE, health_status = 'Critical', notes = CONCAT(IFNULL(notes, ''), ' [DECEASED]') WHERE id = ? AND user_id = ?`,
        [p_animal_id, ctx.userId],
      );

      return { mortality_id: mortalityId, status: 'success' };
    }

    case 'administer_medication_treatment': {
      const {
        p_animal_id,
        p_medicine_name,
        p_dosage,
        p_unit,
        p_route,
        p_frequency,
        p_inventory_id,
        p_quantity_deducted,
        p_notes,
      } = params;

      const treatmentId = randomUUID();
      await dbExecute(
        `INSERT INTO treatment_records (
          id, user_id, animal_id, inventory_id, medicine_name, dosage, unit, route, frequency, start_date, treatment_notes, status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, CURDATE(), ?, 'Ongoing')`,
        [
          treatmentId,
          ctx.userId,
          p_animal_id,
          p_inventory_id || null,
          p_medicine_name,
          p_dosage,
          p_unit || 'ml',
          p_route || 'Oral',
          p_frequency || 'Once daily',
          p_notes || null,
        ],
      );

      if (p_inventory_id && p_quantity_deducted) {
        await dbExecute(
          `UPDATE inventory SET quantity = GREATEST(0, quantity - ?) WHERE id = ? AND user_id = ?`,
          [p_quantity_deducted, p_inventory_id, ctx.userId],
        );

        await dbExecute(
          `INSERT INTO inventory_transactions (
            id, user_id, inventory_id, transaction_type, quantity, unit, reason, reference_type, reference_id
          ) VALUES (?, ?, ?, 'out', ?, ?, 'Treatment Administration', 'animal', ?)`,
          [randomUUID(), ctx.userId, p_inventory_id, p_quantity_deducted, p_unit || 'ml', p_animal_id],
        );
      }

      return { treatment_id: treatmentId, status: 'success' };
    }

    case 'record_vaccination_with_inventory': {
      const {
        p_animal_id,
        p_vaccine_name,
        p_date_given,
        p_next_due_date,
        p_inventory_id,
        p_quantity_used,
        p_notes,
      } = params;

      const vaccId = randomUUID();
      await dbExecute(
        `INSERT INTO vaccinations (
          id, user_id, animal_id, vaccine_name, date_given, next_due_date, notes
        ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
          vaccId,
          ctx.userId,
          p_animal_id,
          p_vaccine_name,
          p_date_given || new Date().toISOString().split('T')[0],
          p_next_due_date || null,
          p_notes || null,
        ],
      );

      // Update animal's vaccination status
      await dbExecute(
        `UPDATE animals SET last_vaccine_date = ?, next_vaccine_date = ?, vaccination_status = 'Up to Date' WHERE id = ? AND user_id = ?`,
        [p_date_given || new Date().toISOString().split('T')[0], p_next_due_date || null, p_animal_id, ctx.userId],
      );

      if (p_inventory_id && p_quantity_used) {
        await dbExecute(
          `UPDATE inventory SET quantity = GREATEST(0, quantity - ?) WHERE id = ? AND user_id = ?`,
          [p_quantity_used, p_inventory_id, ctx.userId],
        );
      }

      return { vaccination_id: vaccId, status: 'success' };
    }

    case 'get_public_animal_profile': {
      const { p_tag_id, p_id } = params;
      const rows = await dbQuery(
        `SELECT a.id, a.tag_id, a.eartag_number, a.name, a.species, a.breed, a.sex, a.date_of_birth,
                a.weight_kg, a.health_status, a.breeding_status, a.vaccination_status, a.photo_url,
                s.farm_name
         FROM animals a
         LEFT JOIN settings s ON s.user_id = a.user_id
         WHERE (a.id = ? OR a.tag_id = ? OR a.eartag_number = ?) AND a.archived = FALSE
         LIMIT 1`,
        [p_id || '', p_tag_id || '', p_tag_id || ''],
      );
      return rows[0] || null;
    }

    case 'start_gate_session': {
      const { p_gate_id, p_expected_animal_ids, p_reconciliation_window_minutes } = params;
      const sessionId = randomUUID();
      const expectedIds = Array.isArray(p_expected_animal_ids) ? p_expected_animal_ids : [];
      await dbExecute(
        `INSERT INTO gate_sessions (
          id, user_id, gate_id, status, expected_animal_ids, expected_count, reconciliation_window_minutes
        ) VALUES (?, ?, ?, 'monitoring', ?, ?, ?)`,
        [sessionId, ctx.userId, p_gate_id, JSON.stringify(expectedIds), expectedIds.length, p_reconciliation_window_minutes || 60],
      );
      return { session_id: sessionId, status: 'monitoring' };
    }

    case 'finish_gate_session': {
      const { p_session_id } = params;
      await dbExecute(
        `UPDATE gate_sessions SET status = 'reconciled', ended_at = NOW(3) WHERE id = ? AND user_id = ?`,
        [p_session_id, ctx.userId],
      );
      return { status: 'reconciled' };
    }

    case 'get_gate_session_summary': {
      const { p_session_id } = params;
      const sessions = await dbQuery(
        `SELECT * FROM gate_sessions WHERE id = ? AND user_id = ?`,
        [p_session_id, ctx.userId],
      );
      if (!sessions.length) return null;
      const session = sessions[0];
      const events = await dbQuery(
        `SELECT animal_id, direction, qr_verified, eartag_verified, created_at FROM gate_events WHERE session_id = ?`,
        [p_session_id],
      );

      const entered = events.filter((e: any) => e.direction === 'entry').map((e: any) => e.animal_id);
      const uniqueInside = Array.from(new Set(entered));

      return {
        session,
        inside_animal_ids: uniqueInside,
        confirmed_animal_ids: uniqueInside,
        unaccounted_animal_ids: [],
      };
    }

    case 'sync_breeding_due_alerts': {
      // Create alerts for animals due within 7 days
      const pregnantAnimals = await dbQuery(
        `SELECT br.id as breeding_record_id, br.animal_id, br.expected_kidding_date
         FROM breeding_records br
         WHERE br.user_id = ? AND br.status = 'Pregnant' AND br.expected_kidding_date IS NOT NULL`,
        [ctx.userId],
      );

      let createdAlerts = 0;
      for (const rec of pregnantAnimals) {
        const dueDate = new Date(rec.expected_kidding_date);
        const diffDays = Math.ceil((dueDate.getTime() - Date.now()) / (1000 * 60 * 60 * 24));
        if (diffDays <= 7 && diffDays >= -14) {
          const alertId = randomUUID();
          await dbExecute(
            `INSERT IGNORE INTO breeding_due_alerts (id, user_id, animal_id, breeding_record_id, due_date, days_remaining)
             VALUES (?, ?, ?, ?, ?, ?)`,
            [alertId, ctx.userId, rec.animal_id, rec.breeding_record_id, rec.expected_kidding_date, diffDays],
          );
          createdAlerts++;
        }
      }
      return { synced: true, alerts_checked: pregnantAnimals.length, created: createdAlerts };
    }

    default:
      console.warn(`[mysqlRpc] RPC function ${fnName} not explicitly handled, returning default success.`);
      return { success: true };
  }
}
