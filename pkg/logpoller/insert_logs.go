package logpoller

// maxPostgresBindParams is the largest number of parameters PostgreSQL accepts in a
// single query: the parameter count of a Bind message is sent as an int16.
const maxPostgresBindParams = 65535

// InsertLogsQuery inserts a batch of log rows.
//
// The store binds a slice of rows to it, so sqlx expands the VALUES tuple once per
// row. Every bound parameter must appear exactly once, inside that tuple, for
// MaxBatchInsertSize to be accurate; created_at is set by the database (NOW()) and
// therefore is not bound.
const InsertLogsQuery = `INSERT INTO ton.log_poller_logs (
			filter_id,
			chain_id,
			address,
			event_sig,
			data_header,
			data_payload,
			tx_hash,
			tx_lt,
			tx_timestamp,
			msg_lt,
			msg_index,
			block_workchain,
			block_shard,
			block_seqno,
			block_root_hash,
			block_file_hash,
			master_block_seqno,
			created_at,
			expires_at
		) VALUES (
			:filter_id,
			:chain_id,
			:address,
			:event_sig,
			:data_header,
			:data_payload,
			:tx_hash,
			:tx_lt,
			:tx_timestamp,
			:msg_lt,
			:msg_index,
			:block_workchain,
			:block_shard,
			:block_seqno,
			:block_root_hash,
			:block_file_hash,
			:master_block_seqno,
			NOW(),
			:expires_at
		) ON CONFLICT DO NOTHING
	`

// MaxBatchInsertSize is the largest number of log rows that fits in a single
// PostgreSQL insert. It is derived from InsertLogsQuery so that it follows the
// statement if a bound column is added or removed.
func MaxBatchInsertSize() uint32 {
	paramsPerRow := countBindParams(InsertLogsQuery)
	if paramsPerRow == 0 {
		return 0
	}
	return maxPostgresBindParams / paramsPerRow
}

// countBindParams returns the number of distinct named parameters (":name") in query,
// the same set of parameters sqlx binds. String literals, quoted identifiers and
// "::" casts are skipped.
func countBindParams(query string) uint32 {
	names := make(map[string]struct{})
	for i := 0; i < len(query); i++ {
		switch query[i] {
		case '\'', '"':
			// Skip the literal; a doubled quote inside it is an escaped quote.
			quote := query[i]
			for i++; i < len(query); i++ {
				if query[i] != quote {
					continue
				}
				if i+1 < len(query) && query[i+1] == quote {
					i++
					continue
				}
				break
			}
		case ':':
			if i+1 < len(query) && query[i+1] == ':' {
				// Cast operator, not a parameter.
				i++
				continue
			}
			end := i + 1
			for end < len(query) && isBindParamChar(query[end]) {
				end++
			}
			if end > i+1 {
				names[query[i+1:end]] = struct{}{}
				i = end - 1
			}
		}
	}
	return uint32(len(names)) //nolint:gosec // G115: a statement has far fewer parameters than max uint32
}

func isBindParamChar(c byte) bool {
	return c == '_' ||
		(c >= '0' && c <= '9') ||
		(c >= 'a' && c <= 'z') ||
		(c >= 'A' && c <= 'Z')
}
