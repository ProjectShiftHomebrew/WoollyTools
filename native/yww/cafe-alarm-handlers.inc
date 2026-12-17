    runtime.register_handler(
        "coreinit", "OSSetAlarm",
        [this](CPUContext& cpu, GuestMemory&) {
            const uint32_t alarm = cpu.gpr[3];
            validate_range(alarm, abi::kOsAlarmSize, cpu.pc,
                           MemoryAccess::read);
            validate_range(alarm, abi::kOsAlarmSize, cpu.pc,
                           MemoryAccess::write);
            if (abi::read_u32(memory_, alarm, abi::kAlarmTagOffset,
                              cpu.pc) != abi::kOsAlarmTag) {
                fault("invalid alarm", alarm, abi::kOsAlarmSize, cpu.pc,
                      MemoryAccess::read);
            }
            const uint64_t fire_at =
                static_cast<uint64_t>(cpu.gpr[4]) << 32 | cpu.gpr[5];
            abi::write_u32(memory_, alarm, abi::kAlarmCallbackOffset,
                           cpu.gpr[6], cpu.pc);
            abi::write_u64(memory_, alarm, abi::kAlarmNextFireOffset, fire_at,
                           cpu.pc);
            abi::write_u64(memory_, alarm, abi::kAlarmPeriodOffset, 0,
                           cpu.pc);
            abi::write_u32(memory_, alarm, abi::kAlarmStateOffset, 1,
                           cpu.pc);
            abi::write_u32(memory_, alarm, abi::kAlarmContextOffset, 0,
                           cpu.pc);
            armed_alarms_.insert(alarm);
            return HleAction::return_to_lr;
        });
    runtime.register_handler(
        "coreinit", "OSCancelAlarm",
        [this](CPUContext& cpu, GuestMemory&) {
            const uint32_t alarm = cpu.gpr[3];
            validate_range(alarm, abi::kOsAlarmSize, cpu.pc,
                           MemoryAccess::read);
            validate_range(alarm, abi::kOsAlarmSize, cpu.pc,
                           MemoryAccess::write);
            if (abi::read_u32(memory_, alarm, abi::kAlarmTagOffset,
                              cpu.pc) != abi::kOsAlarmTag) {
                fault("invalid alarm", alarm, abi::kOsAlarmSize, cpu.pc,
                      MemoryAccess::read);
            }
            const uint32_t was_active =
                abi::read_u32(memory_, alarm, abi::kAlarmStateOffset, cpu.pc);
            abi::write_u32(memory_, alarm, abi::kAlarmStateOffset, 0,
                           cpu.pc);
            abi::write_u64(memory_, alarm, abi::kAlarmNextFireOffset, 0,
                           cpu.pc);
            cpu.gpr[3] = was_active != 0;
            return HleAction::return_to_lr;
        });
    runtime.register_handler(
        "coreinit", "OSGetAlarmUserData",
        [this](CPUContext& cpu, GuestMemory&) {
            const uint32_t alarm = cpu.gpr[3];
            validate_range(alarm, abi::kOsAlarmSize, cpu.pc,
                           MemoryAccess::read);
            if (abi::read_u32(memory_, alarm, abi::kAlarmTagOffset,
                              cpu.pc) != abi::kOsAlarmTag) {
                fault("invalid alarm", alarm, abi::kOsAlarmSize, cpu.pc,
                      MemoryAccess::read);
            }
            cpu.gpr[3] = abi::read_u32(
                memory_, alarm, abi::kAlarmUserDataOffset, cpu.pc);
            return HleAction::return_to_lr;
        });
