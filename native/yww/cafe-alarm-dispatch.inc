void CafeCoreinit::dispatch_due_alarms() {
    if (machine_ == nullptr || armed_alarms_.empty()) {
        return;
    }

    const uint64_t now = ticks_;
    for (const uint32_t alarm : armed_alarms_) {
        if (abi::read_u32(memory_, alarm, abi::kAlarmTagOffset, 0) !=
            abi::kOsAlarmTag) {
            fault("invalid alarm", alarm, abi::kOsAlarmSize, 0,
                  MemoryAccess::read);
        }
        if (abi::read_u32(memory_, alarm, abi::kAlarmStateOffset, 0) == 0) {
            continue;
        }

        const uint64_t next_fire =
            abi::read_u64(memory_, alarm, abi::kAlarmNextFireOffset, 0);
        if (next_fire > now) {
            continue;
        }

        const uint32_t callback =
            abi::read_u32(memory_, alarm, abi::kAlarmCallbackOffset, 0);
        const uint64_t period =
            abi::read_u64(memory_, alarm, abi::kAlarmPeriodOffset, 0);
        if (period == 0) {
            abi::write_u32(memory_, alarm, abi::kAlarmStateOffset, 0, 0);
            abi::write_u64(memory_, alarm, abi::kAlarmNextFireOffset, 0, 0);
        } else {
            const uint64_t elapsed = now - next_fire;
            const uint64_t steps = elapsed / period + 1;
            const uint64_t max_steps =
                (std::numeric_limits<uint64_t>::max() - next_fire) / period;
            const uint64_t following =
                steps > max_steps
                    ? std::numeric_limits<uint64_t>::max()
                    : next_fire + steps * period;
            abi::write_u64(memory_, alarm, abi::kAlarmNextFireOffset,
                           following, 0);
        }

        if (callback != 0) {
            // OSAlarmHandler receives (OSAlarm*, OSContext*). This runtime
            // dispatches timer callbacks between guest instruction slices, so
            // no interrupt context is active and r4 is null.
            machine_->queue_callback(callback, alarm, 0, 0, 0, true);
        }
    }
}
